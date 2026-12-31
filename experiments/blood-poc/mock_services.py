"""Loopback-only mock HTTP and Wyoming TTS fixtures."""
import http.server, json, os, socketserver, threading, time

MULTILINGUAL = os.environ.get("MOCK_MULTILINGUAL") == "1"

class HTTP(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def do_GET(self):
        if self.path not in ('/health', '/v1/models', '/v1/audio/voices'):
            self.send_error(404)
            return
        value = {'/health': {'status': 'ok'}, '/v1/models': {'data': [{'id': 'demo', 'languages': ['en']}]}, '/v1/audio/voices': {'voices': ['demo'], 'aliases': {}}}[self.path]
        if MULTILINGUAL and self.path == '/v1/models':
            value['data'] += [{'id': 'demo-it', 'languages': ['it']}, {'id': 'demo-ko', 'languages': ['ko']}]
        if MULTILINGUAL and self.path == '/v1/audio/voices':
            value['voices'] += ['Italian Voice', 'Korean Voice']
        body = json.dumps(value).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.path != '/v1/audio/speech' or data.get('response_format') != 'pcm' or data.get('input') != 'test':
            self.send_error(400)
            return
        self.send_response(200)
        self.send_header('Content-Type','application/octet-stream')
        self.send_header('Transfer-Encoding','chunked')
        self.end_headers()
        for chunk in (b'\0' * 2400, b'\0' * 2400):
            self.wfile.write(f'{len(chunk):x}\r\n'.encode() + chunk + b'\r\n')
            self.wfile.flush()
            time.sleep(.15)
        self.wfile.write(b'0\r\n\r\n'); self.wfile.flush()

class Wyoming(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(3)
        header = json.loads(self.rfile.readline())
        if header['type'] == 'describe':
            if MULTILINGUAL:
                voices = [{"name": "demo", "languages": ["en"]}, {"name": "Italian Voice", "languages": ["it"]}, {"name": "Korean Voice", "languages": ["ko"]}]
                self.wfile.write((json.dumps({"type": "info", "data": {"tts": [{"name": "Fixture", "voices": voices}]}}) + "\n").encode())
            else:
                self.wfile.write(b'{"type":"info","data":{"tts":[]}}\n')
            self.wfile.flush()
            return
        assert header['type'] == 'synthesize'
        data = json.loads(self.rfile.read(header['data_length']))
        assert data['text'] == 'test'
        def send(kind, data=None, payload=b''):
            metadata = json.dumps(data).encode() if data is not None else b''
            header = json.dumps({"type": kind, "data_length": len(metadata), "payload_length": len(payload)}).encode() + b'\n'
            self.wfile.write(header + metadata + payload)
            self.wfile.flush()
        fmt = {"rate": 24000, "width": 2, "channels": 1}
        send('audio-start', fmt)
        send('audio-chunk', fmt, b'\0' * 2400)
        send('audio-chunk', fmt, b'\0' * 2400)
        send('audio-stop')

class TCP(socketserver.ThreadingTCPServer):
    allow_reuse_address = True

with http.server.ThreadingHTTPServer(('127.0.0.1',18765),HTTP) as httpd, TCP(('127.0.0.1',18766),Wyoming) as wy:
    threading.Thread(target=httpd.serve_forever,daemon=True).start()
    print('fixtures ready',flush=True)
    wy.serve_forever()
