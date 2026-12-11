"""Package the shared browser workspaces and their built-in Node server."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

root = Path(__file__).resolve().parent.parent
subprocess.run([os.environ.get('DEVKIT_NODE', 'node'), str(root / 'scripts/update-readme.mjs')], cwd=root, check=True)
metadata = json.loads((root / 'package.json').read_text(encoding='utf-8'))
version = metadata['version']
manifest = json.loads((root / 'dist/.vite/manifest.json').read_text(encoding='utf-8'))
catalog = root / 'dist/.vite/official-plugins.json'
if not catalog.is_file():
    subprocess.run([os.environ.get('DEVKIT_NODE', 'node'), str(root / 'scripts/official-plugins.mjs'), '--ensure'], cwd=root, check=True)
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
if 'task-search/worker.js' not in assets:
    raise ValueError('Missing offline search assets. Rebuild the shared application.')
output = root / f'artifacts/release-{version}'
output.mkdir(parents=True, exist_ok=True)
archive = output / f'DevKit_ProjectCenter_{version}_node24.zip'
package = {'name': 'devkit-project-center', 'version': version, 'private': True, 'type': 'module', 'engines': {'node': '>=24'}, 'scripts': {'start': 'node server/start.mjs'}}
package.update({key: metadata[key] for key in ('author', 'license')})
readme_files = ('README.md', 'README.zh-CN.md', 'app-icon.svg', 'LICENSE')
readme_templates = ('README.template.md', 'README.en.template.md')


def write_bundle(bundle):
    bundle.write(catalog, 'official-plugins.json')
    for asset in sorted(assets):
        source = (root / 'dist' / asset).resolve()
        if not source.is_relative_to((root / 'dist').resolve()):
            raise ValueError('Unsafe asset path')
        bundle.write(source, f'dist/{asset}')
    bundle.writestr('dist/.vite/manifest.json', json.dumps(entries, ensure_ascii=False))
    for notice in sorted((root / 'dist/licenses').glob('*.txt')):
        if f'licenses/{notice.name}' not in assets:
            bundle.write(notice, f'dist/licenses/{notice.name}')
    for folder in ['server', 'shared']:
        for source in sorted((root / folder).iterdir()):
            if source.name != 'todo-lists.mjs' and source.suffix in {'.mjs', '.sh', '.ps1'} and not source.name.endswith(('.check.mjs', '.test.mjs')):
                bundle.write(source, f'{folder}/{source.name}')
    for chapter in sorted((root / 'server/linux-manual').glob('*.md')):
        bundle.write(chapter, chapter.relative_to(root).as_posix())
    for stylesheet in ('scrollbars.css', 'focus.css', 'text-controls.css'):
        bundle.write(root / 'shared' / stylesheet, 'shared/' + stylesheet)
    for name in json.loads((root / 'scripts/server-runtime.json').read_text(encoding='utf-8')):
        source_folder = root / 'node_modules' / name
        if not (source_folder / 'package.json').is_file():
            raise FileNotFoundError(f'Missing server dependency: {source_folder}')
        excluded = {'node_modules', 'test', 'examples'}
        entry = json.loads((source_folder / 'package.json').read_text(encoding='utf-8')).get('main', '')
        if not entry.lstrip('./').startswith('build/'):
            excluded.add('build')
        for source in sorted(source_folder.rglob('*')):
            parts = source.relative_to(source_folder).parts
            if source.is_file() and not excluded.intersection(parts) and source.suffix != '.node':
                bundle.write(source, source.relative_to(root).as_posix())
    bundle.writestr('package.json', json.dumps(package, indent=2))
    bundle.write(root / 'docs/project-center.md', 'GUIDE.zh-CN.md')
    for name in readme_files:
        bundle.write(root / name, name)
    for image in sorted((root / 'docs/assets').glob('*.svg')):
        bundle.write(image, image.relative_to(root).as_posix())
    for guide in sorted((root / 'docs').rglob('*.md')):
        if guide.name not in readme_templates:
            bundle.write(guide, guide.relative_to(root).as_posix())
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
the command with the same backup. Keep copies containing secrets private.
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
        assert bundle.read('official-plugins.json') == catalog.read_bytes()
        assert 'server/todo-lists.mjs' not in bundle.namelist()
        assert not any(name.startswith('ssh-node/') or name.endswith('.devkit-plugin') or '/mermaid.min-' in name for name in bundle.namelist())
    temporary_archive.replace(archive)
with archive.open('rb') as packaged:
    checksum = hashlib.sha256()
    for chunk in iter(lambda: packaged.read(1024 * 1024), b''):
        checksum.update(chunk)
    digest = checksum.hexdigest()
(output / 'PROJECT-SERVER-SHA256SUMS').write_text(f'{digest}  {archive.name}\n', encoding='ascii')
(output / 'project-server.json').write_text(json.dumps({'version': version, 'name': archive.name, 'bytes': archive.stat().st_size, 'sha256': digest, 'nodeRuntimeIncluded': False, 'requiredHostNode': '24+', 'pluginCatalogSha256': hashlib.sha256(catalog.read_bytes()).hexdigest(), 'architecture': 'portable JavaScript'}, indent=2), encoding='utf-8')
for name in readme_files:
    shutil.copyfile(root / name, output / name)
shutil.copytree(root / 'docs', output / 'docs', dirs_exist_ok=True, ignore=shutil.ignore_patterns(*readme_templates))
subprocess.run([os.environ.get('DEVKIT_NODE', 'node'), str(root / 'scripts/clean-artifacts.mjs'), '--retention-only'], cwd=root, check=True)
print(f'Built {archive.name}: {archive.stat().st_size} bytes, SHA256 {digest}')
