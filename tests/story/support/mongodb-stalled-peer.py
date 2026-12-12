"""A bounded test peer that answers MongoDB hello and holds listDatabases."""
import json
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


def hello_document():
    values = [('isWritablePrimary', True), ('ismaster', True), ('helloOk', True),
              ('minWireVersion', 0), ('maxWireVersion', 25), ('maxBsonObjectSize', 16777216),
              ('maxMessageSizeBytes', 48000000), ('maxWriteBatchSize', 100000),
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
        child = subprocess.Popen([worker], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            child.stdin.write(json.dumps({'action': 'listDatabases', 'port': listener.getsockname()[1]}).encode())
            child.stdin.close()
            if not entered.wait(10): raise RuntimeError(f'no metadata request: {failures}')
            if child.poll() is not None or closed.is_set(): raise RuntimeError('worker or socket already closed')
            child.terminate()
            child.wait(timeout=5)
            if not closed.wait(5): raise RuntimeError('worker socket remained open')
            if child.returncode != -signal.SIGTERM or failures: raise RuntimeError(f'unexpected result: {failures}')
            print(json.dumps({'requestObserved': True, 'socketClosed': True, 'workerReaped': True}))
        finally:
            stopping.set()
            if child.poll() is None:
                child.kill()
                child.wait()


if __name__ == '__main__':
    run(sys.argv[1])
