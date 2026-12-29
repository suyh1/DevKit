"""Package the shared browser workspaces and their built-in Node server."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import zipfile

root = Path(__file__).resolve().parent.parent
subprocess.run([os.environ.get('DEVKIT_NODE', 'node'), str(root / 'scripts/update-readme.mjs')], cwd=root, check=True)
metadata = json.loads((root / 'package.json').read_text(encoding='utf-8'))
version = metadata['version']
manifest = json.loads((root / 'dist/.vite/manifest.json').read_text(encoding='utf-8'))
entries, assets = {}, {'portal.html', 'transfer.html'}


def include(key):
    if key in entries:
        return
    entry = manifest[key]
    entries[key] = entry
    assets.add(entry['file'])
    assets.update(entry.get('css', []))
    assets.update(entry.get('assets', []))
    for dependency in entry.get('imports', []) + entry.get('dynamicImports', []):
        include(dependency)


include('portal.html')
include('transfer.html')
policy = json.loads((root / 'scripts/runtime-assets.json').read_text(encoding='utf-8'))
chunks = json.loads((root / 'dist/.vite/runtime-chunks.json').read_text(encoding='utf-8'))
if any(name not in policy['dist'] and (name not in chunks or not re.fullmatch(policy['chunk'], name)) for name in assets):
    raise ValueError('Rebuild the shared application without optional plugin payloads.')
output = root / f'artifacts/release-{version}'
output.mkdir(parents=True, exist_ok=True)
archive = output / f'DevKit_ProjectCenter_{version}_node24.zip'
package = {'name': 'devkit-project-center', 'version': version, 'private': True, 'type': 'module', 'engines': {'node': '>=24'}, 'scripts': {'start': 'node server/start.mjs'}}
package.update({key: metadata[key] for key in ('author', 'license')})
readme_files = ('README.md', 'README.zh-CN.md', 'app-icon.svg', 'LICENSE')
readme_templates = ('README.template.md', 'README.en.template.md')
docs = root / 'docs'


def release_documents():
    for folder, directories, files in os.walk(docs):
        if Path(folder) == docs and 'design' in directories:
            directories.remove('design')
        for name in files:
            if name not in readme_templates and name.endswith(('.md', '-license.txt', '.svg', '.png', '.jpg', '.webp')):
                yield Path(folder) / name


documents = sorted(release_documents())


def write_bundle(bundle):
    for asset in sorted(assets):
        source = (root / 'dist' / asset).resolve()
        if not source.is_relative_to((root / 'dist').resolve()):
            raise ValueError('Unsafe asset path')
        bundle.write(source, f'dist/{asset}')
    bundle.writestr('dist/.vite/manifest.json', json.dumps(entries, ensure_ascii=False))
    bundle.writestr('dist/.vite/runtime-chunks.json', json.dumps(sorted(assets.intersection(chunks))))
    for notice in sorted((root / 'dist/licenses').glob('*.txt')):
        name = f'licenses/{notice.name}'
        if name not in policy['dist']:
            raise ValueError(f'Unexpected release notice: {name}')
        if name not in assets:
            bundle.write(notice, f'dist/{name}')
    for name in policy['sources']:
        bundle.write(root / name, name)
    runtime_files = json.loads((root / 'scripts/server-runtime-files.json').read_text(encoding='utf-8'))
    for name in json.loads((root / 'scripts/server-runtime.json').read_text(encoding='utf-8')):
        source_folder = root / 'node_modules' / name
        if not (source_folder / 'package.json').is_file():
            raise FileNotFoundError(f'Missing server dependency: {source_folder}')
        excluded = {'node_modules', 'test', 'examples'}
        entry = json.loads((source_folder / 'package.json').read_text(encoding='utf-8')).get('main', '')
        if not entry.lstrip('./').startswith('build/'):
            excluded.add('build')
        for relative in runtime_files.get(name, ['.']):
            item = source_folder / relative
            if not item.exists():
                raise FileNotFoundError(f'Missing server runtime file: {item}')
            sources = sorted(item.rglob('*')) if item.is_dir() else [item]
            for source in sources:
                parts = source.relative_to(source_folder).parts
                if source.is_file() and not excluded.intersection(parts) and source.suffix != '.node':
                    bundle.write(source, source.relative_to(root).as_posix())
    bundle.writestr('package.json', json.dumps(package, indent=2))
    # The setup guide is also available at the ZIP root, one level above its sibling guides.
    guide = (docs / 'project-center.md').read_text(encoding='utf-8')
    bundle.writestr('GUIDE.zh-CN.md', re.sub(r'\]\((?=[\w.-]+\.md[#)])', '](docs/', guide))
    for name in readme_files:
        bundle.write(root / name, name)
    for source in documents:
        bundle.write(source, source.relative_to(root).as_posix())
    bundle.writestr('README.txt', '''DevKit Shared Workspaces
Requires Node.js 24+ on the host. Clients only need a modern browser.
No npm install, build, Python, or Electron is needed for this ZIP.

Windows PowerShell
$env:DEVKIT_PROJECT_PASSWORD="replace-with-a-separate-password"
$env:DEVKIT_SHARE_PROJECTS="true"
node server/start.mjs

Linux and macOS
DEVKIT_PROJECT_PASSWORD="replace-with-a-separate-password" DEVKIT_SHARE_PROJECTS=true node server/start.mjs

The default address is 0.0.0.0:8765. Enable at least one shared workspace on the
first start. Saved settings are reused; explicit true/false environment values
override individual settings. See docs/workspace-sharing.md for the complete
workspace and permission matrix, HTTPS settings, and visitor access controls.

Configuration defaults to ./configs beside server/. To restore a ZIP, stop
the server and run node server/start.mjs --restore-configs <backup.zip> with
the same DEVKIT_PROJECT_DATA setting used at launch. If interrupted, rerun
the command with the same backup. Add --preview to check the destination and
plugin differences before restoring. Packages and their enabled state stay
local. Keep copies containing secrets private.
No user data is included in this archive. See GUIDE.zh-CN.md for setup.
''')


with tempfile.TemporaryDirectory(prefix='project-server-', dir=output) as directory:
    scratch = Path(directory)
    temporary_archive = scratch / archive.name
    with zipfile.ZipFile(temporary_archive, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as bundle:
        write_bundle(bundle)
    with zipfile.ZipFile(temporary_archive) as bundle:
        assert bundle.testzip() is None
        assert 'dist/index.html' not in bundle.namelist()
        assert not any('tool.worker-' in name for name in bundle.namelist())
        plugin_data = set(policy['pluginData'])
        for name in bundle.namelist():
            if plugin_data.intersection(name.lower().split('/')) or name.lower().endswith('.devkit-plugin'):
                raise ValueError(f'Plugin data found in standalone service: {name}')
        sources = {name for name in bundle.namelist() if name.startswith(('server/', 'shared/'))}
        assert sources == set(policy['sources'])
        assert not any(name.endswith('.node') for name in bundle.namelist())
    temporary_archive.replace(archive)
with archive.open('rb') as packaged:
    checksum = hashlib.sha256()
    for chunk in iter(lambda: packaged.read(1024 * 1024), b''):
        checksum.update(chunk)
    digest = checksum.hexdigest()
(output / 'PROJECT-SERVER-SHA256SUMS').write_text(f'{digest}  {archive.name}\n', encoding='ascii')
(output / 'project-server.json').write_text(json.dumps({'version': version, 'name': archive.name, 'bytes': archive.stat().st_size, 'sha256': digest, 'nodeRuntimeIncluded': False, 'requiredHostNode': '24+', 'architecture': 'portable JavaScript'}, indent=2), encoding='utf-8')
for name in readme_files:
    shutil.copyfile(root / name, output / name)
for source in documents:
    destination = output / source.relative_to(root)
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, destination)
subprocess.run([os.environ.get('DEVKIT_NODE', 'node'), str(root / 'scripts/clean-artifacts.mjs'), '--retention-only'], cwd=root, check=True)
print(f'Built {archive.name}: {archive.stat().st_size} bytes, SHA256 {digest}')
