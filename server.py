#!/usr/bin/env python3
"""Optional self-hosting server for Blue Bag Checker (the app also works as a plain static site).

  GET  /*         static files from ./public
  POST /api/ocr   JPEG body -> {"candidates": ["40501067", ...], "text": "..."}

OCR uses the local `tesseract` binary to find IKEA article numbers
(printed on price tags as 123.456.78).
"""
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from PIL import Image, ImageOps

ROOT = os.path.dirname(os.path.abspath(__file__))
HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8792"))
MAX_UPLOAD = 6 * 1024 * 1024

OCR_SLOTS = threading.Semaphore(3)
POOL = ThreadPoolExecutor(6)

# 123.456.78 with OCR-tolerant separators; or 8 bare digits.
ART_RE = re.compile(r"(?<![\d])(\d{3})\s?[.,·:'\-\s]\s?(\d{3})\s?[.,·:'\-\s]\s?(\d{2})(?![\d])")
BARE_RE = re.compile(r"(?<![\d.,])(\d{8})(?![\d.,])")


def tesseract(path, psm):
    try:
        out = subprocess.run(
            ["tesseract", path, "-", "--psm", str(psm), "-l", "eng"],
            capture_output=True, timeout=12, text=True,
        )
        return out.stdout
    except Exception:
        return ""


def ocr(jpeg_bytes):
    img = Image.open(io.BytesIO(jpeg_bytes))
    img = ImageOps.exif_transpose(img).convert("L")
    # Upscale small crops so 8-10px digits become readable.
    if img.width < 1400:
        s = 1400 / img.width
        img = img.resize((int(img.width * s), int(img.height * s)), Image.LANCZOS)
    img = ImageOps.autocontrast(img, cutoff=1)
    with tempfile.TemporaryDirectory() as td:
        p = os.path.join(td, "f.png")
        img.save(p)
        texts = list(POOL.map(lambda m: tesseract(p, m), (11, 6)))
    text = "\n".join(texts)
    cands = []
    for m in ART_RE.finditer(text):
        c = "".join(m.groups())
        if c not in cands:
            cands.append(c)
    for m in BARE_RE.finditer(text):
        c = m.group(1)
        if c not in cands:
            cands.append(c)
    return cands, text


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".json": "application/json",
        ".webmanifest": "application/manifest+json",
        ".svg": "image/svg+xml",
    }

    def send_head(self):
        # Only serve the static site, never source/hidden files.
        parts = [x for x in self.path.split("?")[0].split("/") if x]
        if any(x.startswith(".") for x in parts) or (parts and parts[0] == "tools") or self.path.split("?")[0].endswith(".py"):
            self.send_error(404)
            return None
        return super().send_head()

    def end_headers(self):
        # Always revalidate so updates show up immediately.
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):
        if "/api/" in (self.path or "") or os.environ.get("VERBOSE"):
            sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))

    def do_POST(self):
        if self.path != "/api/ocr":
            self.send_error(404)
            return
        n = int(self.headers.get("Content-Length") or 0)
        if not 0 < n <= MAX_UPLOAD:
            self.send_error(413)
            return
        body = self.rfile.read(n)
        if not OCR_SLOTS.acquire(timeout=10):
            self.send_error(503, "busy")
            return
        try:
            cands, text = ocr(body)
        except Exception as e:
            self.send_error(400, str(e)[:100])
            return
        finally:
            OCR_SLOTS.release()
        data = json.dumps({"candidates": cands, "text": text[:2000]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Serving {ROOT} on http://{HOST}:{PORT}", file=sys.stderr)
    srv.serve_forever()
