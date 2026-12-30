#!/usr/bin/env python3
"""Exercise the built XPI using disposable Zotero data. Never reuse an existing profile."""
from pathlib import Path
import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread
import json
import shutil
import subprocess
import tempfile
import zipfile


def article(edition=None, marked=False):
    """One-page synthetic article, padded before the trailer for truncation tests."""
    lines = ["Restoring publication files with reliable document verification", "DOI 10.1234/example",
             "Synthetic sample for full text repair and annotation integrity verification."]
    if edition:
        lines.insert(0, edition)
    stream = b"BT /F1 12 Tf 20 720 Td 20 TL " + b" T* ".join(
        b"(" + line.encode() + b") Tj" for line in lines) + b" ET"
    data = b"%PDF-1.4\n" + b"% unused padding for test\n" * 440
    offsets = []
    annots = b" /Annots [6 0 R]" if marked else b""
    mark = [b"<< /Type /Annot /Subtype /Highlight /Rect [18 714 400 735] /QuadPoints [18 735 400 735 18 714 400 714] /C [1 1 0] /P 3 0 R >>"] if marked else []
    for index, obj in enumerate([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R" + annots + b" >>",
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ] + mark, 1):
        offsets.append(len(data))
        data += f"{index} 0 obj\n".encode() + obj + b"\nendobj\n"
    pos = len(data)
    data += f"xref\n0 {len(offsets)+1}\n0000000000 65535 f \n".encode()
    for offset in offsets:
        data += f"{offset:010d} 00000 n \n".encode()
    return data + f"trailer\n<< /Size {len(offsets)+1} /Root 1 0 R >>\nstartxref\n{pos}\n%%EOF\n".encode()


def fixture():
    # Original one-page PDF with an empty page and valid cross-reference table.
    data = b"%PDF-1.4\n"
    offsets = []
    for index, obj in enumerate([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Contents 4 0 R >>",
        b"<< /Length 0 >>\nstream\nendstream",
    ], 1):
        offsets.append(len(data))
        data += f"{index} 0 obj\n".encode() + obj + b"\nendobj\n"
    pos = len(data)
    data += b"xref\n0 5\n0000000000 65535 f \n"
    for offset in offsets:
        data += f"{offset:010d} 00000 n \n".encode()
    return data + f"trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n{pos}\n%%EOF\n".encode()


class FixtureModel(BaseHTTPRequestHandler):
    """Disposable loopback fixture. No production endpoint, logs, or tokens."""
    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path != "/v1/chat/completions":
            return self.send_error(404)
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if request.get("model") != "fixture":
            return self.send_error(400)
        text = ("Source identifier GSE41538 in the study.\nDATA_AVAILABILITY: NotReported\n"
                "DATA_ACCESSION: Not reported\nZOTERO_TAGS_JSON_START\n"
                '{"evidence":["Evidence:E2"]}\nZOTERO_TAGS_JSON_END')
        data = json.dumps({"choices": [{"message": {"content": text}, "finish_reason": "stop"}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("binary", type=Path)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    manifest = json.loads((root / "addon/manifest.json").read_text())
    package = root / "dist" / f"zotero-literature-flow-{manifest['version']}.xpi"
    profile = Path(tempfile.mkdtemp(prefix="lf-harness-")).resolve()
    print(profile, flush=True)
    for name in ["extensions", "data"]:
        (profile / name).mkdir()
    prefs = {
        "extensions.zotero.useDataDir": True, "extensions.zotero.dataDir": str(profile / "data"),
        "extensions.zotero.httpServer.enabled": False, "extensions.zotero.sync.autoSync": False,
        "extensions.zotero.firstRun": False, "extensions.zotero.firstRun2": False, "extensions.zotero.integration.skipInstallation": True,
        "extensions.update.enabled": False, "extensions.autoDisableScopes": 0, "app.update.auto": False,
    }
    (profile / "user.js").write_text("".join(f'user_pref("{k}",{json.dumps(v)});\n' for k,v in prefs.items()))
    (profile / "fixture.pdf").write_bytes(fixture())
    (profile / "published.pdf").write_bytes(article("Version of Record"))
    (profile / "accepted.pdf").write_bytes(article("Accepted Manuscript"))
    (profile / "embedded.pdf").write_bytes(article(marked=True))
    (profile / "complete.pdf").write_bytes(article())
    (profile / "truncated.pdf").write_bytes(article()[:-70])
    shutil.copy(package, profile / "extensions/literatureflow@zotero.local.xpi")
    manifest.update(name="LF isolated check", version="1.0")
    manifest["applications"]["zotero"]["id"] = "lf-check@zotero.local"
    manifest["applications"]["zotero"]["update_url"] = "https://example.invalid/updates.json"
    (profile / "identifier.pdf").write_bytes(article("Dataset GSE41038 and replication GSE41038"))
    server = HTTPServer(("127.0.0.1", 0), FixtureModel)
    Thread(target=server.serve_forever, daemon=True).start()
    source = (root / "scripts/smoke_zotero.js").read_text().replace("TEST_PROFILE", json.dumps(str(profile)))
    source = source.replace("FIXTURE_ENDPOINT", f"http://127.0.0.1:{server.server_port}/v1")
    with zipfile.ZipFile(profile / "extensions/lf-check@zotero.local.xpi", "w") as archive:
        archive.writestr("manifest.json", json.dumps(manifest))
        archive.writestr("bootstrap.js", source)
    with (profile / "run.log").open("wb") as log:
        proc = subprocess.Popen([str(args.binary), "-no-remote", "-profile", str(profile), "-purgecaches"],
                                stdout=log, stderr=log)
        try:
            proc.wait(timeout=110)
        except subprocess.TimeoutExpired:
            proc.terminate()
            proc.wait(timeout=10)
            raise
        finally:
            server.shutdown()
            server.server_close()
    result = json.loads((profile / "check.json").read_text())
    print(json.dumps(result, ensure_ascii=False))
    if proc.returncode or not result.get("passed"):
        raise SystemExit("Check failed. Disposable profile retained for diagnosis.")
    shutil.rmtree(profile)


if __name__ == "__main__":
    main()
