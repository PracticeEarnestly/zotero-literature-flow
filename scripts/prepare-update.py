#!/usr/bin/env python3
"""Prepare the stable Zotero feed explicitly, never as part of a preview build."""
import hashlib
import json
import re
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
releases = "https://github.com/PracticeEarnestly/zotero-literature-flow/releases"
version = json.loads((root / "package.json").read_text())["version"]
if not re.fullmatch(r"\d+\.\d+\.\d+", version):
    raise SystemExit("Expected a stable version")
xpi = root / "dist" / f"zotero-literature-flow-{version}.xpi"
with zipfile.ZipFile(xpi) as package:
    manifest = json.loads(package.read("manifest.json"))
zotero = manifest["applications"]["zotero"]
if (manifest["version"] != version or zotero["id"] != "literatureflow@zotero.local"
        or zotero["update_url"] != f"{releases}/latest/download/update.json"):
    raise SystemExit("Build the stable XPI before preparing updates")
update = {
    "version": version,
    "update_link": f"{releases}/download/v{version}/{xpi.name}",
    "update_hash": "sha256:" + hashlib.sha256(xpi.read_bytes()).hexdigest(),
    "applications": {"zotero": {k: zotero[k] for k in ("strict_min_version", "strict_max_version")}},
}
feed = {"addons": {zotero["id"]: {"updates": [update]}}}
(root / "updates.json").write_text(json.dumps(feed, indent=2) + "\n")
