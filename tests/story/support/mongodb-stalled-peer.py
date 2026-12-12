"""A bounded test peer that answers MongoDB hello and holds listDatabases."""
import json
from pathlib import Path
import resource
import signal
import socket
import struct
import subprocess
import sys
import threading

entered = threading.Event()
closed = threading.Event()
stopping = threading.Event()
failures = []
mode = sys.argv[2] if len(sys.argv) > 2 else 'stalled'
oversized = mode == 'oversized'
allow_response = threading.Event()


def hello_document():
    values = [('isWritablePrimary', True), ('ismaster', True), ('helloOk', True),
              ('minWireVersion', 0), ('maxWireVersion', 25), ('maxBsonObjectSize', 16777216),
              ('maxMessageSizeBytes', 1073741824 if oversized else 48000000), ('maxWriteBatchSize', 100000),
              ('logicalSessionTimeoutMinutes', 30), ('connectionId', 1), ('ok', 1.0)]
    fields = bytearray()
    for name, value in values:
        key = name.encode() + b'\0'
        if isinstance(value, bool): fields += b'\x08' + key + bytes([value])
        elif isinstance(value, int): fields += b'\x10' + key + struct.pack('<i', value)
        else: fields += b'\x01' + key + struct.pack('<d', value)
    return struct.pack('<i', len(fields) + 5) + fields + b'\0'


def read_exact(connection, size):
    data = b''
    while len(data) < size:
        part = connection.recv(size - len(data))
        if not part: return None
        data += part
    return data


def limits(pid):
    lines = Path(f'/proc/{pid}/limits').read_text().splitlines()
    values = {}
    for label in ('Max address space', 'Max core file size'):
        line = next(line for line in lines if line.startswith(label))
        value = line[len(label):].split()[0]
        values[label] = None if value == 'unlimited' else int(value)
    if values['Max address space'] is None or not 0 < values['Max address space'] <= 512 * 1024 * 1024 or values['Max core file size'] != 0:
        raise RuntimeError(f'unexpected worker limits: {values}')
    return values


def serve(connection):
    try:
        connection.settimeout(15)
        while not stopping.is_set():
            header = read_exact(connection, 16)
            if header is None: return
            length, request_id, _, opcode = struct.unpack('<iiii', header)
            if not 16 <= length <= 1024 * 1024: raise ValueError('invalid frame length')
            payload = read_exact(connection, length - 16)
            if payload is None: return
            if b'listdatabases\0' in payload.lower():
                entered.set()
                if oversized:
                    if not allow_response.wait(5): raise ValueError('worker limit was not confirmed')
                    connection.sendall(struct.pack('<iiii', 805306368, 9, request_id, 2013))
                try:
                    if connection.recv(1) == b'': closed.set()
                except ConnectionResetError:
                    closed.set()
                return
            if not any(token in payload.lower() for token in (b'ismaster\0', b'hello\0')):
                raise ValueError('unexpected operation')
            body = hello_document()
            if opcode == 2004: body, response_opcode = struct.pack('<iqii', 0, 0, 0, 1) + body, 1
            elif opcode == 2013: body, response_opcode = struct.pack('<iB', 0, 0) + body, 2013
            else: raise ValueError('unexpected opcode')
            connection.sendall(struct.pack('<iiii', len(body) + 16, 9, request_id, response_opcode) + body)
    except ValueError as error:
        failures.append(str(error))
    except OSError:
        pass
    finally:
        connection.close()


def run(worker):
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        listener.listen()
        listener.settimeout(.1)
        def accept():
            while not stopping.is_set():
                try: connection, _ = listener.accept()
                except TimeoutError: continue
                except OSError: return
                threading.Thread(target=serve, args=(connection,), daemon=True).start()
        threading.Thread(target=accept, daemon=True).start()
        if mode == 'serve-only':
            try:
                print(json.dumps({'port': listener.getsockname()[1]}), flush=True)
                if not entered.wait(10): raise RuntimeError(f'no metadata request: {failures}')
                print(json.dumps({'requestObserved': True}), flush=True)
                if not closed.wait(10): raise RuntimeError('worker socket remained open')
                if failures: raise RuntimeError(f'unexpected peer result: {failures}')
                print(json.dumps({'socketClosed': True}), flush=True)
            finally:
                stopping.set()
            return
        command = [worker]
        if mode == 'inherited':
            inherited, _ = resource.getrlimit(resource.RLIMIT_AS)
            limit = 480 * 1024 * 1024 if inherited == resource.RLIM_INFINITY else min(inherited, 480 * 1024 * 1024)
            command = ['prlimit', f'--as={limit}:', worker]
        child = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            child.stdin.write(json.dumps({'action': 'listDatabases', 'port': listener.getsockname()[1]}).encode())
            child.stdin.close()
            if not entered.wait(10): raise RuntimeError(f'no metadata request: {failures}')
            if child.poll() is not None or closed.is_set(): raise RuntimeError('worker or socket already closed')
            worker_limits = limits(child.pid)
            if mode == 'inherited' and worker_limits['Max address space'] > limit:
                raise RuntimeError('stricter inherited address-space limit was raised')
            if oversized:
                allow_response.set()
                child.wait(timeout=10)
                if not closed.wait(5): raise RuntimeError('worker socket remained open')
                output = child.stdout.read()
                if child.returncode == 0 or output or failures: raise RuntimeError('oversized response was accepted')
                print(json.dumps({'requestObserved': True, 'socketClosed': True, 'workerReaped': True,
                                  'addressSpaceLimited': True, 'coreFileLimitZero': True, 'partialOutput': False}))
                return
            child.terminate()
            child.wait(timeout=5)
            if not closed.wait(5): raise RuntimeError('worker socket remained open')
            if child.returncode != -signal.SIGTERM or failures: raise RuntimeError(f'unexpected result: {failures}')
            result = {'requestObserved': True, 'socketClosed': True, 'workerReaped': True,
                      'addressSpaceLimited': True, 'coreFileLimitZero': True}
            if mode == 'inherited': result['inheritedLimitPreserved'] = True
            print(json.dumps(result))
        finally:
            stopping.set()
            if child.poll() is None:
                child.kill()
                child.wait()


if __name__ == '__main__':
    run(sys.argv[1])
