"""Loopback browser rehearsal. Pass a browser launcher that accepts a URL.
The launcher must use a disposable profile. No real credentials or downloads.
"""
import base64
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import re
import subprocess
import sys
import time

# Test the real click handler, mock both dialog decisions and capture the Blob
# before the save action. The script runs only in the local test document.
PROBE = """
(async ()=>{
 const b=document.querySelector('button');
 const done=info=>fetch('/result',{method:'POST',body:JSON.stringify(info)});
 try {
   window.confirm=()=>false;
   await b.onclick();
   await fetch('/cancel',{method:'POST',body:'ok'});
   window.confirm=()=>true;
   let file;
   const create=URL.createObjectURL;
   URL.createObjectURL=function(blob){file=blob;return create.call(URL,blob);};
   HTMLAnchorElement.prototype.click=function(){};
   await b.onclick();
   const sha=file?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),
     b=>b.toString(16).padStart(2,'0')).join(''):'';
   await done([navigator.userAgent,document.querySelector('output').textContent,sha]);
 }catch(e){await done([String(e)]);}
})();
"""


def exercise(launcher, stop):
    history, result, cancelled = [], [], []

    class Local(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if self.path != "/":
                self.send_error(404)
                return
            self.forward("/api/v2/document/preview", None)

        def do_POST(self):
            if self.headers.get("Origin") != origin:
                self.send_error(403)
                return
            body = self.rfile.read(int(self.headers["content-length"])).decode()
            if self.path in ["/cancel", "/result"]:
                if self.path == "/result":
                    result.extend(json.loads(body))
                else:
                    cancelled.append(len(history))
                self.send_response(204)
                self.end_headers()
                return
            self.forward(self.path, body)

        def forward(self, path, data):
            block = stop and path.endswith("/chunk") and history[-1][2] == 3
            message = dict(path=path, data=data, stop=block)
            server.stdin.write(json.dumps(message) + "\n")
            server.stdin.flush()
            row = json.loads(server.stdout.readline())
            history.append((path, row["status"], row["reads"]))
            content = base64.b64decode(row["body"])
            if path.endswith("/preview"):
                nonce = re.search(b'nonce="([^"]+)"', content)[1]
                extra = b'<script nonce="' + nonce + b'">' + PROBE.encode() + b'</script>'
                content = content.replace(b'</html>', extra + b'</html>')
            self.send_response(row["status"])
            for name, value in row["headers"].items():
                self.send_header(name, value)
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

    with subprocess.Popen(["node", "lab-browser.mjs"], cwd=Path(__file__).parent,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as server:
        try:
            cfg = json.loads(server.stdout.readline())
            with HTTPServer(("127.0.0.1", 0), Local) as httpd:
                httpd.timeout = .5
                origin = "http://127.0.0.1:" + str(httpd.server_port)
                browser = subprocess.Popen([*launcher, origin + "/"])
                try:
                    end = time.monotonic() + 30
                    while not result and time.monotonic() < end:
                        httpd.handle_request()
                finally:
                    browser.terminate()
                    browser.wait(timeout=5)
        finally:
            server.stdin.close()
    assert cancelled == [1] and history[0][2] == 0
    assert len(result) == 3 and result[-1] == ("" if stop else cfg["hash"])
    assert history[-1][1:] == ((503, 3) if stop else (200, 32))
    print(result, history[-1])


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("Zadejte spouštěč místního testovacího prohlížeče.")
    for interrupted in [False, True]:
        exercise(sys.argv[1:], interrupted)
