#!/usr/bin/env python3
"""Exercise the built XPI using disposable Zotero data. Never reuse an existing profile."""
from pathlib import Path
import argparse
import json
import shutil
import subprocess
import tempfile
import zipfile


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
        "extensions.zotero.firstRun": False, "extensions.zotero.integration.skipInstallation": True,
        "extensions.autoDisableScopes": 0, "app.update.auto": False,
    }
    (profile / "user.js").write_text("".join(f'user_pref("{k}",{json.dumps(v)});\n' for k,v in prefs.items()))
    (profile / "fixture.pdf").write_bytes(fixture())
    shutil.copy(package, profile / "extensions/literatureflow@zotero.local.xpi")
    manifest.update(name="LF isolated check", version="1.0")
    manifest["applications"]["zotero"]["id"] = "lf-check@zotero.local"
    manifest["applications"]["zotero"]["update_url"] = "https://example.invalid/updates.json"
    source = (root / "scripts/smoke_zotero.js").read_text().replace("TEST_PROFILE", json.dumps(str(profile)))
    with zipfile.ZipFile(profile / "extensions/lf-check@zotero.local.xpi", "w") as archive:
        archive.writestr("manifest.json", json.dumps(manifest))
        archive.writestr("bootstrap.js", source)
    with (profile / "run.log").open("wb") as log:
        proc = subprocess.Popen([str(args.binary), "-no-remote", "-profile", str(profile), "-purgecaches"],
                                stdout=log, stderr=log)
        proc.wait(timeout=85)
    result = json.loads((profile / "check.json").read_text())
    print(json.dumps(result, ensure_ascii=False))
    if proc.returncode or not result.get("passed"):
        raise SystemExit("Check failed. Disposable profile retained for diagnosis.")
    shutil.rmtree(profile)


if __name__ == "__main__":
    main()
