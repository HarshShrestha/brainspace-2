"""HTTP adapter for the BrainSpace RAG worker.

Exposes the same request/response contract as the stdin/stdout worker:
POST JSON {"operation": "index"|"embed_query"|"answer", "payload": {...}}
-> {"ok": true, "data": ...} or {"ok": false, "status": <code>, "message": "..."}

Used as a Vercel Python service entrypoint; also runnable locally.
"""

from __future__ import annotations

import json
from http.server import BaseHTTPRequestHandler

from brainspace_rag.worker import handle


class handler(BaseHTTPRequestHandler):
    def do_POST(self):  # noqa: N802 (Vercel Python runtime expects this name)
        try:
            length = int(self.headers.get("content-length") or 0)
        except ValueError:
            length = 0
        raw = self.rfile.read(length) if length > 0 else b""
        try:
            request = json.loads(raw.decode("utf-8")) if raw else None
        except (ValueError, UnicodeDecodeError):
            request = None

        result = handle(request)
        status = 200 if result.get("ok") else int(result.get("status") or 500)
        body = json.dumps(result, allow_nan=False).encode("utf-8")

        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802
        if self.path in ("/health", "/health/live", "/api/health/live"):
            body = b'{"ok":true}'
            self.send_response(200)
            self.send_header("content-type", "application/json; charset=utf-8")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        body = b'{"ok":false,"status":404,"message":"Not found."}'
        self.send_response(404)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):  # keep default noise out of function logs
        return
