#!/usr/bin/env python3
"""Compare local MongoDB metadata workers using an owned, empty server."""
import argparse
import json
import os
from pathlib import Path
import socket
import statistics
import subprocess
import tempfile
import time


def owned_listener(pid, port):
    inodes = set()
    for fd in Path(f'/proc/{pid}/fd').iterdir():
        try:
            value = os.readlink(fd)
            if value.startswith('socket:['): inodes.add(value[8:-1])
        except FileNotFoundError:
            continue
    address = f'0100007F:{port:04X}'
    for line in Path('/proc/net/tcp').read_text().splitlines()[1:]:
        fields = line.split()
        if fields[1] == address and fields[3] == '0A' and fields[9] in inodes: return True
    return False


def measure(server, workers):
    with tempfile.TemporaryDirectory(prefix='ide-mongo-bench-') as directory:
        with socket.socket() as reservation:
            reservation.bind(('127.0.0.1', 0))
            port = reservation.getsockname()[1]
        child = subprocess.Popen([server, '--bind_ip', '127.0.0.1', '--port', str(port),
            '--dbpath', directory, '--unixSocketPrefix', directory, '--logpath', str(Path(directory) / 'server.log'),
            '--quiet', '--setParameter', 'diagnosticDataCollectionEnabled=false'],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(200):
                if child.poll() is not None: raise RuntimeError('fixture server exited')
                if owned_listener(child.pid, port): break
                time.sleep(.05)
            else: raise RuntimeError('fixture listener was not owned by its server')
            samples, expected = [[], []], None
            for iteration in range(9):
                for index in ([0, 1] if iteration % 2 == 0 else [1, 0]):
                    if child.poll() is not None or not owned_listener(child.pid, port): raise RuntimeError('server identity changed')
                    start = time.monotonic()
                    response = subprocess.run([workers[index]], input=json.dumps({'action': 'listDatabases', 'port': port}),
                        text=True, capture_output=True, timeout=10, check=True)
                    elapsed = (time.monotonic() - start) * 1000
                    names = sorted(json.loads(response.stdout))
                    if expected is None: expected = names
                    if names != expected: raise RuntimeError('database-name results differ')
                    if iteration >= 2: samples[index].append(elapsed)
            for name, values in zip(('baseline', 'candidate'), samples):
                print(f'{name}: n={len(values)}, median={statistics.median(values):.2f} ms, range={min(values):.2f}–{max(values):.2f} ms')
            print('Two warmups; worker startup and shutdown included; external load uncontrolled.')
        finally:
            if child.poll() is None: child.terminate()
            try: child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill(); child.wait(); raise RuntimeError('fixture server required forced cleanup')
            if child.returncode != 0: raise RuntimeError(f'fixture server exit {child.returncode}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mongod', required=True)
    parser.add_argument('--baseline', required=True)
    parser.add_argument('--candidate', required=True)
    args = parser.parse_args()
    measure(str(Path(args.mongod).resolve(strict=True)),
            [str(Path(args.baseline).resolve(strict=True)), str(Path(args.candidate).resolve(strict=True))])
