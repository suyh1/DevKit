"""Build an RPM directly from the verified Electron runtime, never from a DEB."""
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import subprocess
import sys
import tempfile

from linux_runtime_report import ARCHES, digest, runtime_report

ROOT = Path(__file__).resolve().parent.parent


def build_package(runtime, version, arch, root=ROOT):
    if not re.fullmatch(r'\d+\.\d+\.\d+', version) or arch not in ARCHES:
        raise ValueError('RPM requires a stable version and an x64 or arm64 Linux runtime')
    if not sys.platform.startswith('linux') or not all(shutil.which(tool) for tool in ('rpm', 'rpmbuild', 'rpmkeys', 'rpm2cpio', 'cpio', 'readelf')):
        raise RuntimeError('Linux RPM packaging requires rpm, rpmbuild, rpm2cpio, cpio and binutils')
    report = runtime_report(runtime, arch)
    rpm_arch = ARCHES[arch][0]
    output = root / 'artifacts' / f'linux-{arch}-rpm'
    output.mkdir(parents=True, exist_ok=True)
    if output.resolve() != root.resolve() / 'artifacts' / output.name:
        raise ValueError('Unsafe artifact directory')
    package = output / f'DevKit-{version}-1.{rpm_arch}.rpm'
    with tempfile.TemporaryDirectory(prefix='devkit-rpm-') as directory:
        top = Path(directory)
        payload = top / 'SOURCES/payload'
        app = payload / 'opt/devkit'
        shutil.copytree(runtime, app)
        for path in [app, *app.rglob('*')]:
            executable = path.is_dir() or path.name in ('devkit', 'chrome-sandbox', 'chrome_crashpad_handler') or path.suffix == '.so'
            path.chmod(0o755 if executable else 0o644)
        def write(path, contents, mode=0o644):
            target = payload / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(contents if isinstance(contents, bytes) else contents.encode())
            target.chmod(mode)
        linux = runpy.run_path(str(ROOT / 'scripts/make-deb.py'))
        write('opt/devkit/bin/devkit', linux['desktop_launcher'](), 0o755)
        write('usr/share/applications/devkit.desktop', linux['desktop_entry']())
        write('usr/share/icons/hicolor/128x128/apps/devkit.png', (root / 'build/icons/128x128.png').read_bytes())
        write('usr/share/doc/devkit/runtime-report.json', json.dumps(report, indent=2))
        write('usr/share/doc/devkit/copyright', (root / 'LICENSE').read_bytes())
        (payload / 'usr/bin').mkdir()
        (payload / 'usr/bin/devkit').symlink_to('/opt/devkit/bin/devkit')
        for folder in payload.rglob('*'):
            if not folder.is_symlink() and folder.is_dir():
                folder.chmod(0o755)
        files = []
        for child in sorted(app.iterdir()):
            if not re.fullmatch(r'[\w.+ -]+', child.name):
                raise ValueError(f'Unexpected application path {child.name}')
            if child.name != 'chrome-sandbox':
                files.append(f'"/opt/devkit/{child.name}"')
        spec = (ROOT / 'build/linux/devkit.spec.in').read_text()
        spec = spec.replace('@VERSION@', version).replace('@FILES@', '\n'.join(files))
        spec = spec.replace('@REQUIRES@', '\n'.join('Requires: ' + name for name in report['requires']))
        source = top / 'devkit.spec'
        source.write_text(spec)
        subprocess.run(['rpmbuild', '-bb', '--target', rpm_arch, '--define', f'_topdir {top}', source], check=True)
        result = top / f'RPMS/{rpm_arch}/devkit-{version}-1.{rpm_arch}.rpm'
        target = top / package.name
        result.rename(target)
        subprocess.run([sys.executable, ROOT / 'scripts/verify-rpm.py', target], check=True)
        with tempfile.TemporaryDirectory(dir=output) as stage:
            staged = Path(stage) / target.name
            shutil.copyfile(target, staged)
            staged.chmod(0o644)
            sums = staged.parent / 'SHA256SUMS'
            sums.write_text(f'{digest(staged)}  {target.name}\n')
            sums.chmod(0o644)
            staged.replace(package)
            sums.replace(output / sums.name)
    return package


if __name__ == '__main__':
    node = os.environ.get('NODE', 'node')
    deferred = '--defer-cleanup' in sys.argv
    if not deferred:
        subprocess.run([node, 'scripts/update-readme.mjs'], cwd=ROOT, check=True)
    print(build_package(Path(sys.argv[1]).resolve(), sys.argv[2], sys.argv[3]))
    if not deferred:
        subprocess.run([node, 'scripts/clean-artifacts.mjs', '--retention-only'], cwd=ROOT, check=True)
