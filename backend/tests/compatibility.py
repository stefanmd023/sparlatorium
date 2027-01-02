"""Loopback-only acceptance harness; application server and client are compiled Blood."""
import concurrent.futures
import http.client
import http.server
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import time
import wave

started = threading.Event()
slow_started = threading.Event()
slow_closed = threading.Event()

class LLM(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.path != '/v1/chat/completions' or self.headers.get('Authorization') != 'Bearer fixture-token' or data.get('model') != 'fixture':
            self.send_error(400)
            return
        started.set()
        time.sleep(2)
        content = json.dumps({'text': '안녕하세요! Ciao!', 'language': 'ko'}, ensure_ascii=False)
        body = json.dumps({'choices': [{'message': {'content': content}}]}).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        assert self.path == '/slow'
        self.send_response(200)
        self.send_header('Content-Length', '1')
        self.end_headers()
        self.wfile.flush()
        slow_started.set()
        # Don't deliver a byte for 5 seconds; cancellation must close the client first.
        self.connection.settimeout(4)
        try:
            if self.connection.recv(1) == b'':
                slow_closed.set()
        except (OSError, TimeoutError):
            pass


def request(method, path, body=None, headers=None):
    conn = http.client.HTTPConnection('127.0.0.1', 18768, timeout=6)
    try:
        conn.request(method, path, body, headers or {})
        response = conn.getresponse()
        return response.status, dict(response.getheaders()), response.read()
    finally:
        conn.close()


def ready(proc):
    for _ in range(100):
        if proc.poll() is not None:
            raise RuntimeError(f'Native server exited: {proc.returncode}')
        try:
            if request('GET', '/health')[0] == 200:
                return
        except OSError:
            pass
        time.sleep(.05)
    raise RuntimeError('Native server did not start')


def main():
    binary = os.environ.get('BLOOD_COMPAT', 'sparlatorium-blood-compat')
    with http.server.ThreadingHTTPServer(('127.0.0.1', 18767), LLM) as upstream, tempfile.TemporaryDirectory() as work:
        threading.Thread(target=upstream.serve_forever, daemon=True).start()
        root = Path(work)
        (root / 'assets').mkdir()
        wav = root / 'assets' / 'sample.wav'
        with wave.open(str(wav), 'wb') as audio:
            audio.setparams((1, 2, 24000, 0, 'NONE', 'not compressed'))
            audio.writeframes(b'\x00\x80\xff\x7f' * 1000)
        expected = wav.read_bytes()
        (root / 'outside').write_text('must not be served')
        (root / 'assets' / 'escape').symlink_to(root / 'outside')
        proc = subprocess.Popen([binary], cwd=root)
        try:
            ready(proc)
            assert request('GET', '/health')[2] == b'ok'
            assert request('GET', '/assets/sample.wav')[2] == expected
            status, headers, body = request('GET', '/assets/sample.wav', headers={'Range': 'bytes=44-47'})
            assert status == 206 and body == expected[44:48], (status, body[:100])
            assert request('GET', '/assets/sample.wav', headers={'Range': 'bytes=99999-'})[0] == 416
            assert request('HEAD', '/assets/sample.wav')[::2] == (200, b'')
            assert request('GET', '/assets/escape')[0] != 200
            assert request('GET', '/assets/%2e%2e')[0] != 200
            print('PASS native HTTP, WAV byte range, HEAD and path containment', flush=True)
            headers = {'Content-Type': 'application/json', 'Authorization': 'Basic Zml4dHVyZTp0ZXN0', 'X-Sparlatorium': '1'}
            assert request('GET', '/health', headers={'Host': 'not-configured'})[0] == 403
            assert request('POST', '/draft', b'{}', {'Content-Type': 'application/json'})[0] == 401
            assert request('POST', '/draft', b'{}', {**headers, 'Origin': 'http://example.test'})[0] == 403
            assert not started.is_set(), 'Rejected requests must not reach the worker'
            print('PASS native request-head gate before worker dispatch', flush=True)
            payload = json.dumps({'text': 'Ciao 안녕하세요', 'language': 'it'}, ensure_ascii=False).encode()
            status, _, body = request('POST', '/echo', payload, headers)
            assert status == 200 and json.loads(body) == json.loads(payload), (status, body)
            assert request('POST', '/echo', b'{bad json', headers)[0] >= 400
            assert request('POST', '/echo', b'x' * 2048, headers)[0] == 413
            print('PASS multilingual JSON, malformed JSON and request body limit', flush=True)
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as workers:
                draft = workers.submit(request, 'POST', '/draft', b'{}', headers)
                assert started.wait(3), 'LLM request not dispatched'
                t = time.monotonic()
                assert request('GET', '/health')[0] == 200
                assert time.monotonic() - t < 1, 'LLM worker blocked the HTTP reactor'
                status, _, body = draft.result(timeout=5)
                assert status == 200 and json.loads(body) == {'text': '안녕하세요! Ciao!', 'language': 'ko'}, (status, body)
            print('PASS LLM Bearer authentication, structured multilingual JSON and non-blocking health', flush=True)
            subprocess.run([binary, 'cancel'], cwd=root, check=True, timeout=5)
            assert slow_started.is_set(), 'Cancellation did not contact fixture'
            assert slow_closed.wait(2), 'Cancellation did not close upstream connection promptly'
            print('PASS cancelled socket actually closed', flush=True)
            proc.terminate()
            assert proc.wait(timeout=5) == 0, 'Native HTTP server did not gracefully drain'
            print('PASS SIGTERM graceful shutdown', flush=True)
        finally:
            if proc.poll() is None:
                proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
            upstream.shutdown()

if __name__ == '__main__':
    main()
