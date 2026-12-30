//! Loopback-confined Chromium / Chrome / Brave / Edge CDP-to-DAP stdio bridge.
//!
//! Launches an isolated temporary browser profile (`0700`) with
//! `--remote-debugging-port=0 --remote-debugging-address=127.0.0.1`, translates
//! standard JSON-DAP over stdin/stdout to Chrome DevTools Protocol (CDP) over
//! loopback WebSocket, maps dev-server (`http://localhost:<port>/...`, Vite `/@fs/...`,
//! Webpack/Angular `webpack:///...`) and `file://` script URLs back to
//! workspace-confined source files, and tears down both the browser process and
//! temporary profile directory on session termination.

use std::path::{Component, Path, PathBuf};
use url::{Host, Url};

use crate::workspace::{ensure_within_root, resolve_existing_path_in_root};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedBrowserTarget {
    pub target_url: String,
    pub display_label: String,
}

fn validate_workspace_relative_html(
    workspace_root: &Path,
    working_dir: &Path,
    raw: &str,
) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("Enter a loopback URL (`http://localhost:5173`) or workspace `.html` file.".to_string());
    }
    let rel = Path::new(trimmed);
    if rel.is_absolute() {
        return Err("Browser HTML debug target must be a workspace-relative path.".to_string());
    }
    for comp in rel.components() {
        if matches!(
            comp,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        ) {
            return Err("Browser HTML debug target cannot traverse outside the workspace.".to_string());
        }
    }
    let resolved = resolve_existing_path_in_root(workspace_root, working_dir.join(rel))
        .or_else(|_| resolve_existing_path_in_root(workspace_root, rel))
        .map_err(|_| {
            format!("Workspace HTML file `{trimmed}` was not found in the active workspace.")
        })?;
    ensure_within_root(workspace_root, &resolved)?;
    let is_html = resolved
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("html") || ext.eq_ignore_ascii_case("htm"));
    if !is_html || !resolved.is_file() {
        return Err(
            "Browser file target must be an existing `.html` or `.htm` file inside the workspace."
                .to_string(),
        );
    }
    Ok(resolved)
}

/// Validates that the requested browser target is strictly EITHER:
/// 1. A loopback `http://` or `https://` dev-server URL (`localhost`, `127.0.0.1`, `[::1]`)
///    with no embedded credentials, OR
/// 2. An existing `.html` / `.htm` file inside `workspace_root`.
pub fn validate_browser_debug_target(
    workspace_root: &Path,
    working_dir: &Path,
    raw_target: &str,
) -> Result<ValidatedBrowserTarget, String> {
    let trimmed = raw_target.trim();
    if trimmed.is_empty()
        || trimmed.bytes().any(|b| b < 0x20 || b == 0x7f)
    {
        return Err(
            "Enter a valid loopback dev-server URL (`http://localhost:5173`) or workspace `.html` file."
                .to_string(),
        );
    }

    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("javascript:")
        || lower.starts_with("data:")
        || lower.starts_with("blob:")
        || lower.starts_with("file:")
        || lower.starts_with("chrome:")
        || lower.starts_with("about:")
        || lower.starts_with("ws:")
        || lower.starts_with("wss:")
    {
        return Err(
            "Disallowed browser URL scheme: only loopback `http(s)://localhost:<port>` or workspace-relative `.html` paths are permitted."
                .to_string(),
        );
    }

    if lower.starts_with("http://") || lower.starts_with("https://") {
        let parsed = Url::parse(trimmed)
            .map_err(|e| format!("Invalid browser target URL `{trimmed}`: {e}"))?;
        if !parsed.username().is_empty() || parsed.password().is_some() {
            return Err("Browser debug target URL must not embed credentials.".to_string());
        }
        let is_loopback = match parsed.host() {
            Some(Host::Domain(domain)) => domain.eq_ignore_ascii_case("localhost"),
            Some(Host::Ipv4(ipv4)) => ipv4.is_loopback(),
            Some(Host::Ipv6(ipv6)) => ipv6.is_loopback(),
            None => false,
        };
        if !is_loopback {
            return Err(
                "Browser CDP debugging is restricted to loopback hosts (`localhost`, `127.0.0.1`, `[::1]`) or workspace `.html` files."
                    .to_string(),
            );
        }
        return Ok(ValidatedBrowserTarget {
            target_url: parsed.to_string(),
            display_label: parsed.to_string(),
        });
    }

    if trimmed.contains("://") {
        return Err(
            "Unsupported URL scheme for Browser CDP debugger; use `http://localhost:<port>` or a workspace `.html` file."
                .to_string(),
        );
    }

    let html_abs = validate_workspace_relative_html(workspace_root, working_dir, trimmed)?;
    let file_url = Url::from_file_path(&html_abs)
        .map_err(|_| "Could not encode workspace HTML path as a `file://` URL.".to_string())?;
    let rel_display = html_abs
        .strip_prefix(workspace_root)
        .ok()
        .and_then(|p| p.to_str())
        .unwrap_or(trimmed)
        .to_string();

    Ok(ValidatedBrowserTarget {
        target_url: file_url.to_string(),
        display_label: rel_display,
    })
}

/// Filters optional user browser flags so profile isolation, loopback binding,
/// and browser security sandboxes cannot be overridden.
pub fn validate_browser_extra_args(args: &[String]) -> Result<Vec<String>, String> {
    let mut allowed = Vec::new();
    for raw in args {
        let arg = raw.trim();
        if arg.is_empty() {
            continue;
        }
        let ok = arg == "--headless"
            || arg == "--headless=new"
            || arg == "--auto-open-devtools-for-tabs"
            || arg == "--incognito"
            || arg == "--mute-audio"
            || arg.starts_with("--window-size=");
        if !ok {
            return Err(format!(
                "Unsupported browser flag `{arg}`: allowed flags are `--headless=new`, `--window-size=W,H`, `--auto-open-devtools-for-tabs`, `--incognito`, and `--mute-audio`."
            ));
        }
        allowed.push(arg.to_string());
    }
    Ok(allowed)
}

pub const BROWSER_CDP_DAP_SCRIPT: &str = r#"'use strict';

const cp = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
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

let browserProc = null;
let tempProfileDir = null;
let workspaceRoot = '';
let ws = null;
let cleanedUp = false;
let nextCdpId = 1;
const cdpPending = new Map();
const scriptsById = new Map();
const pendingBreakpoints = new Map();
const activeCdpBreakpoints = new Map();

let currentCallFrames = [];
let stepExpected = false;
let nextVarRef = 1;
const varHandles = new Map();

function resetPausedHandles() {
  nextVarRef = 1;
  varHandles.clear();
}

function cleanupBrowser() {
  if (cleanedUp) return;
  cleanedUp = true;
  if (ws) {
    try { ws.close(); } catch (_) {}
    ws = null;
  }
  if (browserProc && !browserProc.killed) {
    try { browserProc.kill('SIGTERM'); } catch (_) {}
  }
  if (tempProfileDir) {
    const dirToClean = tempProfileDir;
    tempProfileDir = null;
    try {
      fs.rmSync(dirToClean, { recursive: true, force: true });
    } catch (_) {}
  }
}

process.on('SIGTERM', () => { cleanupBrowser(); process.exit(0); });
process.on('SIGINT', () => { cleanupBrowser(); process.exit(0); });
process.on('exit', () => { cleanupBrowser(); });

function cdpCall(method, params) {
  return new Promise((resolve, reject) => {
    if (!ws || ws.readyState !== 1) {
      return reject(new Error('Browser CDP WebSocket is not connected'));
    }
    const id = nextCdpId++;
    cdpPending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isWithinWorkspace(candidatePath) {
  if (!workspaceRoot || !candidatePath) return false;
  const resolved = path.resolve(candidatePath);
  return resolved === workspaceRoot || resolved.startsWith(workspaceRoot + path.sep);
}

function scriptUrlToPath(rawUrl, scriptId) {
  const meta = scriptId ? scriptsById.get(scriptId) : null;
  if (meta && meta.mappedPath) return meta.mappedPath;
  const u = rawUrl || (meta && meta.url) || '';
  if (!u) return null;

  if (u.startsWith('file://')) {
    try {
      const fp = url.fileURLToPath(u);
      return isWithinWorkspace(fp) && fs.existsSync(fp) ? fp : null;
    } catch (_) {
      return null;
    }
  }

  if (u.startsWith('webpack:///') || u.startsWith('ng:///')) {
    const stripped = u.replace(/^(?:webpack|ng):\/\/\/(?:\.\/)?/, '').split('?')[0];
    const candidate = path.resolve(workspaceRoot, stripped);
    if (isWithinWorkspace(candidate) && fs.existsSync(candidate)) return candidate;
  }

  if (u.startsWith('http://') || u.startsWith('https://')) {
    try {
      const parsed = new URL(u);
      let pathname = decodeURIComponent(parsed.pathname || '');
      if (pathname.startsWith('/@fs/')) {
        const fsCandidate = path.resolve('/' + pathname.slice(5));
        if (isWithinWorkspace(fsCandidate) && fs.existsSync(fsCandidate)) return fsCandidate;
      }
      const rel = pathname.replace(/^\/+/, '');
      if (rel) {
        const candidate = path.resolve(workspaceRoot, rel);
        if (isWithinWorkspace(candidate) && fs.existsSync(candidate)) return candidate;
      }
    } catch (_) {}
  }

  return null;
}

function tryExtractInlineSourceMapFile(scriptUrl, sourceMapUrl) {
  if (!sourceMapUrl || !sourceMapUrl.startsWith('data:application/json')) return null;
  const b64Idx = sourceMapUrl.indexOf('base64,');
  if (b64Idx < 0) return null;
  try {
    const rawJson = Buffer.from(sourceMapUrl.slice(b64Idx + 7), 'base64').toString('utf8');
    const map = JSON.parse(rawJson);
    const firstSource = Array.isArray(map.sources) && map.sources[0];
    if (!firstSource || typeof firstSource !== 'string') return null;
    if (firstSource.startsWith('file://')) {
      const fp = url.fileURLToPath(firstSource);
      return isWithinWorkspace(fp) && fs.existsSync(fp) ? fp : null;
    }
    const baseFromScript = scriptUrlToPath(scriptUrl, null);
    const baseDir = baseFromScript ? path.dirname(baseFromScript) : workspaceRoot;
    const candidate = path.resolve(baseDir, firstSource.replace(/^webpack:\/\/\/(?:\.\/)?/, ''));
    return isWithinWorkspace(candidate) && fs.existsSync(candidate) ? candidate : null;
  } catch (_) {
    return null;
  }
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

function buildBreakpointUrlRegex(absFile) {
  const fileHref = url.pathToFileURL(absFile).href;
  const alts = [escapeRegex(fileHref) + '(?:[?#].*)?'];
  if (isWithinWorkspace(absFile)) {
    const relPosix = path.relative(workspaceRoot, absFile).split(path.sep).join('/');
    if (relPosix && !relPosix.startsWith('..')) {
      alts.push('https?:\\/\\/(?:localhost|127\\.0\\.0\\.1|\\[::1\\])(?::\\d+)?\\/' + escapeRegex(relPosix) + '(?:[?#].*)?');
      alts.push('(?:webpack|ng):\\/\\/\\/(?:\\.\\/)?' + escapeRegex(relPosix) + '(?:[?#].*)?');
    }
    const absPosix = absFile.split(path.sep).join('/');
    alts.push('https?:\\/\\/(?:localhost|127\\.0\\.0\\.1|\\[::1\\])(?::\\d+)?\\/@fs' + escapeRegex(absPosix) + '(?:[?#].*)?');
  }
  return '^(?:' + alts.join('|') + ')$';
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
  const urlRegex = buildBreakpointUrlRegex(absFile);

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
        message: err && err.message ? err.message : 'Could not bind browser CDP breakpoint',
      });
    }
  }
  activeCdpBreakpoints.set(absFile, newIds);
  return verifiedList;
}

function handleCdpNotification(method, params) {
  if (method === 'Debugger.scriptParsed') {
    if (params && params.scriptId) {
      const mappedPath =
        tryExtractInlineSourceMapFile(params.url || '', params.sourceMapURL || '') ||
        scriptUrlToPath(params.url || '', null);
      scriptsById.set(params.scriptId, {
        url: params.url || '',
        mappedPath,
      });
    }
    return;
  }
  if (method === 'Runtime.consoleAPICalled') {
    const type = (params && params.type) || 'log';
    const args = Array.isArray(params && params.args) ? params.args : [];
    const rendered = args.map(a => (a.type === 'string' ? a.value : formatRemoteObject(a))).join(' ');
    const category = type === 'error' || type === 'warning' ? 'stderr' : 'stdout';
    sendEvent('output', { category, output: '[browser ' + type + '] ' + rendered + '\n' });
    return;
  }
  if (method === 'Runtime.exceptionThrown') {
    const details = params && params.exceptionDetails;
    const text = (details && ((details.exception && details.exception.description) || details.text)) || 'Uncaught browser exception';
    sendEvent('output', { category: 'stderr', output: '[browser exception] ' + text + '\n' });
    return;
  }
  if (method === 'Debugger.paused') {
    currentCallFrames = (params && params.callFrames) || [];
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
    sendEvent('continued', { threadId: 1, allThreadsStopped: true });
    return;
  }
  if (method === 'Inspector.detached') {
    sendEvent('terminated', {});
  }
}

function httpGetJson(reqUrl, method) {
  return new Promise((resolve, reject) => {
    const req = http.request(reqUrl, { method: method || 'GET', timeout: 2000 }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('HTTP timeout')); });
    req.end();
  });
}

async function discoverPageWebSocketUrl(port) {
  const listUrl = 'http://127.0.0.1:' + port + '/json/list';
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const targets = await httpGetJson(listUrl, 'GET');
      if (Array.isArray(targets)) {
        const page = targets.find(t => t && t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      }
      if (attempt === 10) {
        try {
          const created = await httpGetJson('http://127.0.0.1:' + port + '/json/new?about:blank', 'PUT');
          if (created && created.webSocketDebuggerUrl) return created.webSocketDebuggerUrl;
        } catch (_) {}
      }
    } catch (_) {}
    await new Promise(r => setTimeout(r, 60));
  }
  throw new Error('Timed out waiting for Chromium page target on 127.0.0.1:' + port);
}

function connectCdpWebSocket(wsUrl) {
  return new Promise((resolve, reject) => {
    const WS = globalThis.WebSocket;
    if (typeof WS !== 'function') {
      return reject(new Error('Node.js >= 21 with built-in global WebSocket is required'));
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
    socket.addEventListener('error', () => {
      if (!opened) reject(new Error('Failed to connect to Chromium CDP WebSocket'));
    });
    socket.addEventListener('close', () => {
      for (const [, p] of cdpPending) {
        p.reject(new Error('Browser CDP WebSocket closed'));
      }
      cdpPending.clear();
    });
  });
}

async function handleLaunch(req) {
  const args = req.arguments || {};
  const browserBin = String(args.browserExecutable || '');
  const targetUrl = String(args.targetUrl || '');
  workspaceRoot = path.resolve(String(args.workspaceRoot || args.cwd || process.cwd()));
  const cwd = String(args.cwd || workspaceRoot);
  const extraArgs = Array.isArray(args.args) ? args.args.map(String) : [];
  const stopOnEntry = !!args.stopOnEntry;

  tempProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'paranoid-ide-cdp-'));
  try {
    fs.chmodSync(tempProfileDir, 0o700);
  } catch (_) {}

  const hasGuiDisplay = !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY || process.platform === 'darwin' || process.platform === 'win32');
  const wantsHeadless = extraArgs.some(a => a === '--headless' || a.startsWith('--headless='));
  const browserFlags = [
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
    '--user-data-dir=' + tempProfileDir,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-sync',
    '--disable-extensions',
    '--disable-component-update',
  ];
  if (!hasGuiDisplay && !wantsHeadless) {
    browserFlags.push('--headless=new');
  }
  browserFlags.push(...extraArgs, 'about:blank');

  let portResolved = false;
  let resolvePort;
  let rejectPort;
  const portPromise = new Promise((res, rej) => {
    resolvePort = res;
    rejectPort = rej;
  });

  browserProc = cp.spawn(browserBin, browserFlags, {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderrBuf = '';
  browserProc.stderr.on('data', chunk => {
    const text = chunk.toString('utf8');
    if (!portResolved) {
      stderrBuf += text;
      const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\/[^\s\r\n]+/.exec(stderrBuf);
      if (m) {
        portResolved = true;
        resolvePort(parseInt(m[1], 10));
      }
    }
  });

  browserProc.on('error', err => {
    if (!portResolved) rejectPort(err);
  });

  browserProc.on('exit', code => {
    if (!portResolved) {
      rejectPort(new Error('Browser exited before opening CDP debugging port (code ' + code + ')'));
    }
    cleanupBrowser();
    sendEvent('exited', { exitCode: typeof code === 'number' ? code : 0 });
    sendEvent('terminated', {});
  });

  const cdpPort = await Promise.race([
    portPromise,
    new Promise((_, rej) => setTimeout(() => rej(new Error('Timed out waiting for Chromium DevTools port')), 10000)),
  ]);

  const pageWsUrl = await discoverPageWebSocketUrl(cdpPort);
  await connectCdpWebSocket(pageWsUrl);

  await cdpCall('Page.enable');
  await cdpCall('Runtime.enable');
  await cdpCall('Debugger.enable');

  for (const [absFile, entries] of pendingBreakpoints.entries()) {
    await applyBreakpointsForFile(absFile, entries);
  }

  if (stopOnEntry) {
    stepExpected = true;
    try { await cdpCall('Debugger.pause'); } catch (_) {}
  }

  sendEvent('output', {
    category: 'stdout',
    output: '[CDP attached] Navigating isolated browser session to ' + targetUrl + '\n',
  });
  await cdpCall('Page.navigate', { url: targetUrl });
  sendResponse(req, true, {});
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
        sendResponse(req, true, {});
        return;
      }
      case 'launch': {
        await handleLaunch(req);
        return;
      }
      case 'threads': {
        sendResponse(req, true, {
          threads: [{ id: 1, name: 'Browser Main Thread (CDP)' }],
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
          if (isGlobal && scopes.length > 0) continue;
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
        cleanupBrowser();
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
  cleanupBrowser();
  process.exit(0);
});
"#;
