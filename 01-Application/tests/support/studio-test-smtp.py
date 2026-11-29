"""Isolated SMTP receiver for synthetic browser tests. It never relays mail."""
import base64
import json
import os
from pathlib import Path
import socketserver
import ssl
import sys
from uuid import uuid4

root = Path(sys.argv[1])
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(root / 'test-mail.crt', root / 'test-mail.key')

class Receiver(socketserver.StreamRequestHandler):
    def handle(self):
        def reply(line):
            self.wfile.write((line + '\r\n').encode())
            self.wfile.flush()
        reply('220 studio.test ESMTP')
        recipient = False
        authenticated = False
        restricted_sender = None
        while raw := self.rfile.readline(8192):
            line = raw.decode('ascii', errors='replace').strip()
            command = line.split(' ', 1)[0].upper()
            if command == 'EHLO':
                self.wfile.write(b'250-studio.test\r\n250-AUTH PLAIN\r\n250 SIZE 64000000\r\n')
            elif command == 'AUTH':
                supplied = line.split(' ')[-1]
                if supplied == 'PLAIN':
                    reply('334 ')
                    supplied = self.rfile.readline(2048).decode().strip()
                accounts = {
                    b'\x00test-sender\x00mail-test-only': None,
                    b'\x00test-private\x00private-test-only': 'private@example.invalid',
                    b'\x00test-business\x00business-test-only': 'clubs@example.invalid',
                }
                login = base64.b64decode(supplied)
                authenticated = login in accounts
                restricted_sender = accounts.get(login)
                reply('235 2.7.0 OK' if authenticated else '535 5.7.8 Authentication failed')
            elif command == 'MAIL':
                allowed = not restricted_sender or ('<' + restricted_sender + '>') in line.lower()
                reply('250 OK' if authenticated and allowed else '550 Sender rejected')
            elif command == 'RCPT':
                recipient = authenticated and line.lower().endswith('@example.invalid>')
                reply('250 OK' if recipient else '550 Invalid test recipient')
            elif command == 'DATA' and recipient:
                mode = (root / 'mail-mode').read_text().strip() if (root / 'mail-mode').is_file() else 'accept'
                if mode == 'reject':
                    reply('550 5.7.1 Rejected in test')
                    continue
                reply('354 End data')
                body = bytearray()
                while True:
                    chunk = self.rfile.readline(100000)
                    if not chunk: return
                    if chunk == b'.\r\n': break
                    if chunk.startswith(b'..'): chunk = chunk[1:]
                    body.extend(chunk)
                    if len(body) > 64000000: return
                target = root / (str(uuid4()) + '.eml')
                pending = target.with_suffix('.pending')
                pending.write_bytes(body)
                os.replace(pending, target)
                if mode == 'drop': return
                reply('250 2.0.0 Accepted for test inbox')
            elif command == 'QUIT':
                reply('221 Bye')
                return
            else:
                reply('250 OK')
            self.wfile.flush()

class Server(socketserver.ThreadingTCPServer):
    daemon_threads = True

with Server(('127.0.0.1', 0), Receiver) as server:
    server.socket = context.wrap_socket(server.socket, server_side=True)
    print(json.dumps({'port': server.server_address[1]}), flush=True)
    server.serve_forever()
