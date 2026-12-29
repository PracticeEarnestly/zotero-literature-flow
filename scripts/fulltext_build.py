"""Compile the embedded FullTextFlow module without a second addon manifest."""
from pathlib import Path
import re, subprocess, tempfile, xml.etree.ElementTree as ET

ORDER = [
    "src/config.ts",
    "src/core/SecureStore.ts",
    "src/core/AuthManager.ts",
    "src/core/AttachmentDetector.ts",
    "src/core/AttachmentGuard.ts",
    "src/core/AnnotationMerge.ts",
    "src/core/DuplicateAttachments.ts",
    "src/core/Metadata.ts",
    "src/core/RetrievalStrategy.ts",
    "src/core/PdfVerifier.ts",
    "src/core/PdfSources.ts",
    "src/core/RepairAnnotations.ts",
    "src/core/PdfRepair.ts",
    "src/core/QueueStates.ts",
    "src/core/QuotaRetry.ts",
    "src/core/QueueStore.ts",
    "src/core/JLSSClient.ts",
    "src/core/NativeFullText.ts",
    "src/core/PdfImporter.ts",
    "src/core/CollectionScanner.ts",
    "src/core/FlowEngine.ts",
    "src/core/AutoWatcher.ts",
    "src/ui/DuplicateManager.ts",
    "src/ui/TaskManager.ts",
    "src/ui/AuthWindow.ts",
    "src/ui/Menus.ts",
    "src/addon.ts",

]

def clean_ts(text: str) -> str:
    lines = []
    for line in text.splitlines():
        if line.lstrip().startswith("import "):
            continue
        lines.append(re.sub(r"^(\s*)export\s+", r"\1", line))
    return "\n".join(lines)


def compile_fulltext(root,entries):
    module=root/'fulltext'
    prefix='content/fulltext/'
    entries['FullTextFlow-LICENSE']=(module/'LICENSE').read_bytes()
    for asset in (module/'addon/content').iterdir():
        if asset.suffix=='.xhtml':
            ET.parse(asset)
        elif asset.suffix=='.js':
            subprocess.run(['node','--check',str(asset)],check=True)
        else:
            continue
        entries[prefix+asset.name]=asset.read_bytes()
    with tempfile.TemporaryDirectory() as tmp:
        source=Path(tmp)/'module.ts'
        runtime=source.with_suffix('.js')
        chunks=[(module/'typings/runtime.d.ts').read_text(), 'var LFFullText = (() => {']
        for name in ORDER:
            chunks.extend(['// '+name,clean_ts((module/name).read_text())])
        chunks.append('return new FullTextFlowAddon();})();')
        source.write_text('\n'.join(chunks))
        subprocess.run(['node',str(root/'node_modules/typescript/bin/tsc'),str(source),'--target','ES2022',
                        '--module','none','--lib','ES2022,DOM','--skipLibCheck','--outFile',str(runtime)],check=True)
        subprocess.run(['node','--check',str(runtime)],check=True)
        entries[prefix+'module.js']=runtime.read_bytes()
