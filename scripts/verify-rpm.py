"""Validate a locally built RPM's metadata, payload, permissions and ABI before export."""
import json
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile

from linux_runtime_report import ARCHES, PRIVATE, rpm_spec_template, runtime_report, version_key


def check_preinstall(script, requires):
    # rpmbuild unescapes %% in the embedded shell. The installed check must
    # agree with the offline diagnostic, including the call before unpacking.
    template = rpm_spec_template(Path(__file__).resolve().parent.parent)
    expected = template.split('\n%pre\n')[1].split('\n%post\n')[0].strip().replace('%%', '%')
    if script.strip() != expected or '/usr/bin/sha256sum' not in requires:
        raise ValueError('Unexpected RPM pre-install script or missing sha256sum dependency')


def verify(package, baseline=None):
    match = re.fullmatch(r'DevKit-(\d+\.\d+\.\d+)-1\.(x86_64|aarch64)\.rpm', package.name)
    if not match:
        raise ValueError('Unexpected RPM name')
    arch = next(key for key, value in ARCHES.items() if value[0] == match[2])
    def query(*flags):
        return subprocess.check_output(['rpm', '-qp', *flags, package], text=True).strip()
    subprocess.run(['rpmkeys', '--checksig', package], check=True)
    if query('--qf', '%{NAME}-%{VERSION}-%{RELEASE}.%{ARCH}:%{PAYLOADCOMPRESSOR}') != f'devkit-{match[1]}-1.{match[2]}:gzip':
        raise ValueError('RPM target mismatch')
    requires = set(query('--requires').splitlines())
    check_preinstall(query('--qf', '%{PREIN}'), requires)
    provides = query('--provides').splitlines()
    if any(x.partition('(')[0] in PRIVATE for x in [*provides, *requires]):
        raise ValueError('Private Electron libraries cannot be system dependencies or providers')
    if re.search(r'--no-sandbox|--disable-setuid-sandbox|(?:^|[;&|(\n])\s*(?:/usr/bin/)?(?:dnf|yum|curl|wget|dpkg|rm)\s', query('--scripts')):
        raise ValueError('Unsafe RPM transaction script')
    entries = {}
    for line in query('--qf', '[%{FILENAMES}\t%{FILEMODES:octal}\t%{FILEUSERNAME}:%{FILEGROUPNAME}\t%{FILELINKTOS}\n]').splitlines():
        name, mode, owner, *link = line.split('\t')
        flags = int(mode, 8)
        parts = Path(name).parts
        if ('..' in parts or name in entries or owner != 'root:root' or not (
                name == '/opt/devkit' or name.startswith('/opt/devkit/') or name.startswith('/usr/share/doc/devkit/')
                or name in ['/usr/share/doc/devkit', '/usr/bin/devkit', '/usr/share/applications/devkit.desktop',
                            '/usr/share/icons/hicolor/128x128/apps/devkit.png'])
                or '/'.join(parts[1:4]) in ('opt/devkit/configs', 'opt/devkit/official-plugins')):
            raise ValueError(f'Unexpected path or ownership: {name}')
        if name == '/usr/bin/devkit':
            if not stat.S_ISLNK(flags) or link != ['/opt/devkit/bin/devkit']:
                raise ValueError('Wrong command link')
        elif (not (stat.S_ISREG(flags) or stat.S_ISDIR(flags)) or
              stat.S_IMODE(flags) not in ([0o4755] if name == '/opt/devkit/chrome-sandbox' else [0o644, 0o755])):
            raise ValueError(f'Wrong file mode: {name}')
        entries[name] = stat.S_IMODE(flags)
    for name in ('/opt/devkit/devkit', '/opt/devkit/bin/devkit', '/opt/devkit/chrome_crashpad_handler'):
        if entries.get(name) != 0o755:
            raise ValueError('Missing executable: ' + name)
    if not all(name in entries for name in ('/usr/bin/devkit', '/usr/share/applications/devkit.desktop',
                                             '/usr/share/icons/hicolor/128x128/apps/devkit.png', '/opt/devkit/resources/app.asar')):
        raise ValueError('Incomplete desktop integration')
    with tempfile.TemporaryDirectory(prefix='devkit-rpm-check-') as folder:
        with subprocess.Popen(['rpm2cpio', package], stdout=subprocess.PIPE) as stream:
            subprocess.run(['cpio', '-idm', '--quiet', '--no-absolute-filenames', '--no-preserve-owner',
                            './opt/devkit/*', './usr/share/doc/devkit/runtime-report.json'],
                           stdin=stream.stdout, cwd=folder, check=True)
            if stream.wait():
                raise ValueError('Cannot extract RPM')
        root = Path(folder)
        launcher = (root / 'opt/devkit/bin/devkit').read_text()
        if '--no-sandbox' in launcher or '--disable-setuid-sandbox' in launcher or 'desktop-cli.mjs' not in launcher:
            raise ValueError('Invalid desktop launcher')
        expected = json.loads((root / 'usr/share/doc/devkit/runtime-report.json').read_text())
        actual = runtime_report(root / 'opt/devkit', arch)
        if actual != expected:
            raise ValueError('Packaged ELF files differ from the verified runtime')
        missing = set(actual['requires']) - requires
        if missing:
            raise ValueError(f'Missing RPM dependencies: {sorted(missing)}')
        if baseline and version_key(actual['minimumGlibc']) > version_key(baseline):
            raise ValueError(f'GLIBC {actual["minimumGlibc"]} exceeds approved floor {baseline}')
        print(f'{package.name}: {len(actual["elfFiles"])} ELF, GLIBC {actual["minimumGlibc"]}, {len(requires)} requirements')


if __name__ == '__main__':
    verify(Path(sys.argv[1]).resolve(), sys.argv[2] if len(sys.argv) > 2 else None)
