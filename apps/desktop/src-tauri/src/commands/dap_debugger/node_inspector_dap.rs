//! Self-contained Node.js V8-Inspector-to-DAP stdio adapter bridge.
//!
//! Translates standard Debug Adapter Protocol (`Content-Length` JSON-DAP over
//! stdin/stdout) to Node.js's built-in loopback V8 Inspector (`--inspect-brk=127.0.0.1:0`
//! over `ws://127.0.0.1:<port>/<uuid>`), enabling zero-dependency line
//! breakpoints, stack traces, local/closure/block variable inspection,
//! stepping (`continue`, `next`, `stepIn`, `stepOut`, `pause`), and expression
//! evaluation for both JavaScript (`.js`, `.mjs`, `.cjs`) and TypeScript
//! (`.ts`, `.mts`, `.cts`).

pub const NODE_INSPECTOR_DAP_SCRIPT: &str = r#"'use strict';

const cp = require('child_process');
const path = require('path');
const url = require('url');

let nextDapSeq = 1;
function sendDap(msg) {
  msg.seq = nextDapSeq++;
  const payload = Buffer.from(JSON.stringify(msg), 'utf8');
  const header = Buffer.from('Content-Length: ' + payload.length + '\r\n\r\n', 'ascii');
  process.stdout.write(Buffer.concat([header, payload]));
}

function sendResponse(req, success, body, message) {
  const resp = {
    type: 'response',
    request_seq: req.seq,
    command: req.command,
    success: !!success,
  };
  if (body !== undefined) resp.body = body;
  if (!success && message) resp.message = String(message);
  sendDap(resp);
}

function sendEvent(event, body) {
  sendDap({ type: 'event', event, body: body || {} });
}

let debuggee = null;
let ws = null;
let nextCdpId = 1;
const cdpPending = new Map();
const scriptsById = new Map();
const pendingBreakpoints = new Map();
const activeCdpBreakpoints = new Map();

let configDoneReceived = false;
let initialPauseHandled = false;
let initialPausedFrame = null;
let launchStopOnEntry = false;
let stepExpected = false;

let currentCallFrames = [];
let nextVarRef = 1;
const varHandles = new Map();

function resetPausedHandles() {
  nextVarRef = 1;
  varHandles.clear();
}

function cdpCall(method, params) {
  return new Promise((resolve, reject) => {
    if (!ws || ws.readyState !== 1) {
      return reject(new Error('V8 Inspector WebSocket is not connected'));
    }
    const id = nextCdpId++;
    cdpPending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function scriptUrlToPath(rawUrl, scriptId) {
  const u = rawUrl || (scriptId ? scriptsById.get(scriptId) : '') || '';
  if (!u) return null;
  if (u.startsWith('file://')) {
    try {
      return url.fileURLToPath(u);
    } catch (_) {
      return null;
    }
  }
  if (path.isAbsolute(u)) return u;
  return null;
}

function formatRemoteObject(obj) {
  if (!obj) return 'undefined';
  if (obj.type === 'undefined') return 'undefined';
  if (obj.subtype === 'null') return 'null';
  if (obj.type === 'string') return JSON.stringify(obj.value);
  if (obj.type === 'number' || obj.type === 'boolean' || obj.type === 'bigint') {
    return obj.unserializableValue != null ? String(obj.unserializableValue) : String(obj.value);
  }
  if (obj.preview && Array.isArray(obj.preview.properties)) {
    const props = obj.preview.properties.slice(0, 8).map(p => {
      const val = p.type === 'string' ? JSON.stringify(p.value) : String(p.value);
      return obj.preview.subtype === 'array' ? val : (p.name + ': ' + val);
    });
    const more = obj.preview.overflow ? ', …' : '';
    if (obj.preview.subtype === 'array') {
      return '[' + props.join(', ') + more + ']';
    }
    return '{ ' + props.join(', ') + more + ' }';
  }
  return obj.description != null ? String(obj.description) : ('[' + obj.type + ']');
}

function allocObjectRef(obj) {
  if (!obj || !obj.objectId || obj.subtype === 'null') return 0;
  if (obj.type !== 'object' && obj.type !== 'function') return 0;
  const ref = nextVarRef++;
  varHandles.set(ref, obj.objectId);
  return ref;
}

async function applyBreakpointsForFile(absFile, entries) {
  const prevIds = activeCdpBreakpoints.get(absFile) || [];
  for (const bpId of prevIds) {
    try {
      await cdpCall('Debugger.removeBreakpoint', { breakpointId: bpId });
    } catch (_) {}
  }
  const newIds = [];
  const verifiedList = [];
  const fileHref = url.pathToFileURL(absFile).href;
  const urlRegex = '^(?:' + escapeRegex(fileHref) + '|' + escapeRegex(absFile) + ')$';

  for (const entry of entries) {
    const line0 = Math.max(0, (entry.line | 0) - 1);
    try {
      const res = await cdpCall('Debugger.setBreakpointByUrl', {
        lineNumber: line0,
        urlRegex,
        condition: entry.condition || undefined,
      });
      if (res && res.breakpointId) {
        newIds.push(res.breakpointId);
      }
      const loc = res && Array.isArray(res.locations) && res.locations[0];
      const actualLine = loc && typeof loc.lineNumber === 'number' ? loc.lineNumber + 1 : entry.line;
      verifiedList.push({ verified: true, line: actualLine });
    } catch (err) {
      verifiedList.push({
        verified: false,
        line: entry.line,
        message: err && err.message ? err.message : 'Could not bind breakpoint',
      });
    }
  }
  activeCdpBreakpoints.set(absFile, newIds);
  return verifiedList;
}

function hasBreakpointAtFrame(topFrame) {
  if (!topFrame || !topFrame.location) return false;
  const fp = scriptUrlToPath(topFrame.url, topFrame.location.scriptId);
  if (!fp) return false;
  const norm = path.resolve(fp);
  const bps = pendingBreakpoints.get(norm);
  if (!bps || bps.length === 0) return false;
  const line1 = (topFrame.location.lineNumber | 0) + 1;
  return bps.some(b => Math.abs((b.line | 0) - line1) <= 1);
}

async function maybeReleaseInitialPause() {
  if (initialPauseHandled || !configDoneReceived || !initialPausedFrame) return;
  initialPauseHandled = true;
  if (launchStopOnEntry || hasBreakpointAtFrame(initialPausedFrame[0])) {
    currentCallFrames = initialPausedFrame;
    resetPausedHandles();
    sendEvent('stopped', {
      reason: launchStopOnEntry ? 'entry' : 'breakpoint',
      threadId: 1,
      allThreadsStopped: true,
    });
  } else {
    initialPausedFrame = null;
    try {
      await cdpCall('Debugger.resume');
    } catch (_) {}
  }
}

function handleCdpNotification(method, params) {
  if (method === 'Debugger.scriptParsed') {
    if (params && params.scriptId && params.url) {
      scriptsById.set(params.scriptId, params.url);
    }
    return;
  }
  if (method === 'Debugger.paused') {
    const frames = (params && params.callFrames) || [];
    if (!initialPauseHandled) {
      initialPausedFrame = frames;
      void maybeReleaseInitialPause();
      return;
    }
    currentCallFrames = frames;
    resetPausedHandles();
    const wasStep = stepExpected;
    stepExpected = false;
    let reason = 'breakpoint';
    if (params && params.reason === 'exception') {
      reason = 'exception';
    } else if (wasStep) {
      reason = 'step';
    }
    sendEvent('stopped', {
      reason,
      threadId: 1,
      allThreadsStopped: true,
    });
    return;
  }
  if (method === 'Debugger.resumed') {
    currentCallFrames = [];
    resetPausedHandles();
    if (initialPauseHandled) {
      sendEvent('continued', { threadId: 1, allThreadsStopped: true });
    }
  }
}

function connectInspectorWebSocket(wsUrl) {
  return new Promise((resolve, reject) => {
    const WS = globalThis.WebSocket;
    if (typeof WS !== 'function') {
      return reject(new Error('Node.js runtime does not expose global WebSocket (Node >= 21 required)'));
    }
    const socket = new WS(wsUrl);
    let opened = false;
    socket.addEventListener('open', () => {
      opened = true;
      ws = socket;
      resolve();
    });
    socket.addEventListener('message', ev => {
      let msg;
      try {
        const text = typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8');
        msg = JSON.parse(text);
      } catch (_) {
        return;
      }
      if (typeof msg.id === 'number') {
        const pending = cdpPending.get(msg.id);
        if (pending) {
          cdpPending.delete(msg.id);
          if (msg.error) {
            pending.reject(new Error(msg.error.message || 'CDP error'));
          } else {
            pending.resolve(msg.result || {});
          }
        }
        return;
      }
      if (msg.method) {
        handleCdpNotification(msg.method, msg.params || {});
      }
    });
    socket.addEventListener('error', err => {
      if (!opened) reject(new Error('Failed to connect to Node V8 Inspector WebSocket'));
    });
    socket.addEventListener('close', () => {
      for (const [, p] of cdpPending) {
        p.reject(new Error('Inspector WebSocket closed'));
      }
      cdpPending.clear();
    });
  });
}

async function handleLaunch(req) {
  const args = req.arguments || {};
  const program = String(args.program || '');
  const cwd = String(args.cwd || process.cwd());
  const progArgs = Array.isArray(args.args) ? args.args.map(String) : [];
  const nodeBin = String(args.nodeExecutable || process.execPath);
  launchStopOnEntry = !!args.stopOnEntry;

  const nodeMajor = parseInt(process.versions.node.split('.')[0], 10) || 22;
  const lowerProg = program.toLowerCase();
  const isTs = lowerProg.endsWith('.ts') || lowerProg.endsWith('.mts') || lowerProg.endsWith('.cts');
  const nodeFlags = ['--inspect-brk=127.0.0.1:0'];
  if (isTs && nodeMajor === 22) {
    nodeFlags.push('--experimental-strip-types');
  }

  let wsUrlResolved = false;
  let resolveWsUrl;
  let rejectWsUrl;
  const wsUrlPromise = new Promise((res, rej) => {
    resolveWsUrl = res;
    rejectWsUrl = rej;
  });

  debuggee = cp.spawn(nodeBin, [...nodeFlags, program, ...progArgs], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  debuggee.stdout.on('data', chunk => {
    sendEvent('output', { category: 'stdout', output: chunk.toString('utf8') });
  });

  let stderrBuf = '';
  debuggee.stderr.on('data', chunk => {
    const text = chunk.toString('utf8');
    if (!wsUrlResolved) {
      stderrBuf += text;
      const m = /Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s\r\n]+)/.exec(stderrBuf);
      if (m) {
        wsUrlResolved = true;
        resolveWsUrl(m[1]);
      }
    }
    if (text.includes('Waiting for the debugger to disconnect')) {
      if (ws) {
        try { ws.close(); } catch (_) {}
      }
    }
    const filtered = text
      .split(/\r?\n/)
      .filter(line =>
        !line.startsWith('Debugger listening on ws://127.0.0.1:') &&
        !line.startsWith('For help, see: https://nodejs.org/en/docs/inspector') &&
        !line.startsWith('Debugger attached.') &&
        !line.startsWith('Waiting for the debugger to disconnect...')
      )
      .join('\n');
    if (filtered.trim()) {
      sendEvent('output', { category: 'stderr', output: filtered.endsWith('\n') ? filtered : (filtered + '\n') });
    }
  });

  debuggee.on('error', err => {
    if (!wsUrlResolved) rejectWsUrl(err);
  });

  debuggee.on('exit', (code) => {
    sendEvent('exited', { exitCode: typeof code === 'number' ? code : 0 });
    sendEvent('terminated', {});
  });

  const wsUrl = await Promise.race([
    wsUrlPromise,
    new Promise((_, rej) => setTimeout(() => rej(new Error('Timed out waiting for Node.js V8 Inspector startup')), 8000)),
  ]);

  await connectInspectorWebSocket(wsUrl);
  await cdpCall('Runtime.enable');
  await cdpCall('Debugger.enable');

  for (const [absFile, entries] of pendingBreakpoints.entries()) {
    await applyBreakpointsForFile(absFile, entries);
  }

  await cdpCall('Runtime.runIfWaitingForDebugger');
  sendResponse(req, true, {});
  await maybeReleaseInitialPause();
}

async function handleDapRequest(req) {
  try {
    switch (req.command) {
      case 'initialize': {
        sendResponse(req, true, {
          supportsConfigurationDoneRequest: true,
          supportsEvaluateForHovers: true,
        });
        sendEvent('initialized', {});
        return;
      }
      case 'setBreakpoints': {
        const srcPath = req.arguments && req.arguments.source && req.arguments.source.path;
        const rawBps = (req.arguments && req.arguments.breakpoints) || [];
        if (!srcPath) {
          sendResponse(req, true, { breakpoints: [] });
          return;
        }
        const absFile = path.resolve(String(srcPath));
        const entries = rawBps.map(b => ({
          line: Number(b.line) || 1,
          condition: b.condition ? String(b.condition) : '',
        }));
        pendingBreakpoints.set(absFile, entries);
        if (ws && ws.readyState === 1) {
          const verified = await applyBreakpointsForFile(absFile, entries);
          sendResponse(req, true, { breakpoints: verified });
        } else {
          sendResponse(req, true, {
            breakpoints: entries.map(e => ({ verified: true, line: e.line })),
          });
        }
        return;
      }
      case 'configurationDone': {
        configDoneReceived = true;
        sendResponse(req, true, {});
        await maybeReleaseInitialPause();
        return;
      }
      case 'launch': {
        await handleLaunch(req);
        return;
      }
      case 'threads': {
        sendResponse(req, true, {
          threads: [{ id: 1, name: 'Node.js Main Thread' }],
        });
        return;
      }
      case 'stackTrace': {
        const stackFrames = currentCallFrames.slice(0, 32).map((cf, idx) => {
          const fp = scriptUrlToPath(cf.url, cf.location && cf.location.scriptId);
          const line1 = cf.location ? (cf.location.lineNumber | 0) + 1 : 1;
          const col1 = cf.location ? ((cf.location.columnNumber | 0) + 1) : 1;
          return {
            id: idx + 1,
            name: cf.functionName || '(anonymous)',
            source: fp ? { name: path.basename(fp), path: fp } : undefined,
            line: line1,
            column: col1,
          };
        });
        sendResponse(req, true, { stackFrames, totalFrames: stackFrames.length });
        return;
      }
      case 'scopes': {
        const frameId = (req.arguments && Number(req.arguments.frameId)) || 1;
        const cf = currentCallFrames[frameId - 1];
        if (!cf || !Array.isArray(cf.scopeChain)) {
          sendResponse(req, true, { scopes: [] });
          return;
        }
        const scopes = [];
        for (const sc of cf.scopeChain) {
          const isGlobal = sc.type === 'global';
          const ref = sc.object && sc.object.objectId ? allocObjectRef(sc.object) : 0;
          if (ref <= 0) continue;
          const label = sc.name
            ? (sc.type + ' (' + sc.name + ')')
            : (sc.type.charAt(0).toUpperCase() + sc.type.slice(1));
          scopes.push({
            name: label,
            variablesReference: ref,
            expensive: isGlobal,
          });
        }
        sendResponse(req, true, { scopes });
        return;
      }
      case 'variables': {
        const vref = req.arguments && Number(req.arguments.variablesReference);
        const objectId = vref ? varHandles.get(vref) : null;
        if (!objectId) {
          sendResponse(req, true, { variables: [] });
          return;
        }
        const propRes = await cdpCall('Runtime.getProperties', {
          objectId,
          ownProperties: true,
          accessorPropertiesOnly: false,
          generatePreview: true,
        });
        const variables = [];
        for (const p of (propRes.result || [])) {
          if (!p || !p.name || p.name === '__proto__') continue;
          if (!p.value) continue;
          variables.push({
            name: p.name,
            type: p.value.subtype || p.value.type || null,
            value: formatRemoteObject(p.value),
            variablesReference: allocObjectRef(p.value),
          });
          if (variables.length >= 64) break;
        }
        sendResponse(req, true, { variables });
        return;
      }
      case 'evaluate': {
        const expr = String((req.arguments && req.arguments.expression) || '');
        const frameId = (req.arguments && Number(req.arguments.frameId)) || 1;
        const cf = currentCallFrames[frameId - 1] || currentCallFrames[0];
        let evalRes;
        if (cf && cf.callFrameId) {
          evalRes = await cdpCall('Debugger.evaluateOnCallFrame', {
            callFrameId: cf.callFrameId,
            expression: expr,
            generatePreview: true,
            returnByValue: false,
          });
        } else {
          evalRes = await cdpCall('Runtime.evaluate', {
            expression: expr,
            generatePreview: true,
            returnByValue: false,
          });
        }
        if (evalRes.exceptionDetails) {
          const msg = (evalRes.result && evalRes.result.description) || evalRes.exceptionDetails.text || 'Evaluation threw an exception';
          sendResponse(req, false, undefined, msg);
          return;
        }
        sendResponse(req, true, {
          result: formatRemoteObject(evalRes.result),
          type: (evalRes.result && (evalRes.result.subtype || evalRes.result.type)) || null,
          variablesReference: allocObjectRef(evalRes.result),
        });
        return;
      }
      case 'continue': {
        stepExpected = false;
        await cdpCall('Debugger.resume');
        sendResponse(req, true, { allThreadsContinued: true });
        return;
      }
      case 'next': {
        stepExpected = true;
        await cdpCall('Debugger.stepOver');
        sendResponse(req, true, {});
        return;
      }
      case 'stepIn': {
        stepExpected = true;
        await cdpCall('Debugger.stepInto');
        sendResponse(req, true, {});
        return;
      }
      case 'stepOut': {
        stepExpected = true;
        await cdpCall('Debugger.stepOut');
        sendResponse(req, true, {});
        return;
      }
      case 'pause': {
        stepExpected = true;
        await cdpCall('Debugger.pause');
        sendResponse(req, true, {});
        return;
      }
      case 'disconnect':
      case 'terminate': {
        if (debuggee && !debuggee.killed) {
          try { debuggee.kill('SIGTERM'); } catch (_) {}
        }
        if (ws) {
          try { ws.close(); } catch (_) {}
        }
        sendResponse(req, true, {});
        setTimeout(() => process.exit(0), 30);
        return;
      }
      default: {
        sendResponse(req, true, {});
      }
    }
  } catch (err) {
    sendResponse(req, false, undefined, err && err.message ? err.message : String(err));
  }
}

let inBuf = Buffer.alloc(0);
process.stdin.on('data', chunk => {
  inBuf = Buffer.concat([inBuf, chunk]);
  while (true) {
    const sepIdx = inBuf.indexOf('\r\n\r\n');
    if (sepIdx === -1) break;
    const headerStr = inBuf.slice(0, sepIdx).toString('ascii');
    const m = /Content-Length:\s*(\d+)/i.exec(headerStr);
    if (!m) {
      inBuf = inBuf.slice(sepIdx + 4);
      continue;
    }
    const len = parseInt(m[1], 10);
    const total = sepIdx + 4 + len;
    if (inBuf.length < total) break;
    const bodyStr = inBuf.slice(sepIdx + 4, total).toString('utf8');
    inBuf = inBuf.slice(total);
    let parsed;
    try {
      parsed = JSON.parse(bodyStr);
    } catch (_) {
      continue;
    }
    if (parsed && parsed.type === 'request') {
      void handleDapRequest(parsed);
    }
  }
});

process.stdin.on('end', () => {
  if (debuggee && !debuggee.killed) {
    try { debuggee.kill('SIGTERM'); } catch (_) {}
  }
  process.exit(0);
});
"#;
