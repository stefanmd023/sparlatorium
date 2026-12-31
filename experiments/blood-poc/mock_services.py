"""Loopback-only mock HTTP TTS and Wyoming discovery fixtures."""
import http.server, json, socketserver, threading, time

class HTTP(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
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
        assert json.loads(self.rfile.readline())['type'] == 'describe'
        self.wfile.write(b'{"type":"info","data":{"tts":[]}}\n'); self.wfile.flush()

class TCP(socketserver.ThreadingTCPServer):
    allow_reuse_address = True

with http.server.ThreadingHTTPServer(('127.0.0.1',18765),HTTP) as httpd, TCP(('127.0.0.1',18766),Wyoming) as wy:
    threading.Thread(target=httpd.serve_forever,daemon=True).start()
    print('fixtures ready',flush=True)
    wy.serve_forever()
