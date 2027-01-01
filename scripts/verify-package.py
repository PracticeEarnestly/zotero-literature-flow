#!/usr/bin/env python3
"""Check XPI structure, prompt digests, text assets and accidental secrets/private addresses."""
import hashlib,json,re,zipfile,xml.etree.ElementTree as ET
from pathlib import Path
root=Path(__file__).resolve().parents[1]
v=json.loads((root/'package.json').read_text())['version'];p=root/'dist'/f'zotero-literature-flow-{v}.xpi'
with zipfile.ZipFile(p) as z:
    assert z.testzip() is None
    m=json.loads(z.read('manifest.json'));assert m['version']==v
    assert m['applications']['zotero']['id']=='literatureflow@zotero.local'
    assert m==json.loads((root/'addon/manifest.json').read_text())
    feed=json.loads((root/'updates.json').read_text())
    update,=feed['addons'][m['applications']['zotero']['id']]['updates']
    if update['version']==v:
        assert update['update_hash']=='sha256:'+hashlib.sha256(p.read_bytes()).hexdigest()
        assert update['update_link'].endswith('/v'+v+'/'+p.name)
    panel=ET.fromstring(z.read('content/panel.xhtml'))
    assert panel.findtext('.//{*}header/{*}h1/{*}span')==v,'panel version differs from manifest'
    for asset in ('panel.css','panel.js','dashboard.js','health-panel.js','page-check.js','editions-panel.js'):
        assert f'{asset}?v={v}'.encode() in z.read('content/panel.xhtml')
    assert z.read('FullTextFlow-LICENSE')==(root/'fulltext/LICENSE').read_bytes()
    assert z.read('content/mineru.js') and z.read('content/ocr.js') and z.read('content/review.js') and z.read('content/editions.js') and z.read('content/health.js') and z.read('content/health-panel.js')
    assert b'class RepairAnnotations' in z.read('content/fulltext/module.js')
    assert [n for n in z.namelist() if n.endswith('manifest.json')]==['manifest.json']
    for dialog in ('task-manager','duplicate-manager','auth-window'):
        ET.fromstring(z.read(f'content/fulltext/{dialog}.xhtml'))
        assert z.read(f'content/fulltext/{dialog}.js')
    pack=json.loads(z.read('content/contracts/legacy.json'))
    for stage in pack['stages'].values():assert hashlib.sha256(stage['rawPrompt'].encode()).hexdigest()==stage['rawSha256']
    patterns=[r'gh[pousr]_[A-Za-z0-9]{20,}',r'sk-[A-Za-z0-9_-]{20,}',r'http[s]?://(?:10\.[\d.]+|192\.168\.[\d.]+|172\.(?:1[6-9]|2\d|3[01])\.[\d.]+)',r'BEGIN (?:OPENSSH |RSA )?PRIVATE KEY']
    for name in z.namelist():
        data=z.read(name).decode('utf-8')
        for pattern in patterns:assert not re.search(pattern,data),f'private material in {name}'
        assert not name.startswith(('.local/','tests/'))
print('PASS: ZIP, manifest, XHTML, frozen prompt hashes, no private endpoint/key patterns')
