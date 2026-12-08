from pathlib import Path
import json
import shutil
from poe2_gems import emit_public_profiles, ledger_and_manifest

root=Path('/tmp/koc-qa-artifacts')
source=Path('docs/poe2')
for generation in ['A','B']:
    guide=root/generation/'docs/poe2'
    shutil.copytree(source,guide)
    if generation=='B':
        path=guide/'index.html'
        html=path.read_text(encoding='utf8')
        _,_,manifest,span=ledger_and_manifest(html)
        for ver,spec in manifest.items():
            bundle_file=guide/spec['file']
            bundle=json.loads(bundle_file.read_text(encoding='utf8'))
            spec['revision']+=1
            bundle['revision']=spec['revision']
            bundle_file.write_text(json.dumps(bundle,ensure_ascii=False),encoding='utf8')
        path.write_text(html[:span.start(1)]+json.dumps(manifest,separators=(',',':'))+html[span.end(1):],encoding='utf8')
    emit_public_profiles(guide)
