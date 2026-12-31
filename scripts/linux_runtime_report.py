"""Inspect Linux payloads without executing Electron or loading any native addon."""
import hashlib
import os
import re
import struct
import subprocess
from pathlib import Path

ARCHES = {'x64': ('x86_64', 62, 'ld-linux-x86-64.so.2'), 'arm64': ('aarch64', 183, 'ld-linux-aarch64.so.1')}
PRIVATE = {'libffmpeg.so', 'libvulkan.so.1', 'libvk_swiftshader.so'}


def rpm_spec_template(root):
    """Embed the standalone preflight before RPM installs any application files."""
    spec = (root / 'build/linux/devkit.spec.in').read_text()
    script = (root / 'scripts/check-kylin.sh').read_text()
    start, end = '# BEGIN RPM GLIBC\n', '# END RPM GLIBC\n'
    if spec.count('@RPM_GLIBC_CHECK@') != 1 or script.count(start) != 1 or script.count(end) != 1:
        raise ValueError('Missing or duplicate RPM glibc preflight')
    check, marker, _ = script.partition(start)[2].partition(end)
    if not marker or not check.startswith('check_rpm_glibc() ('):
        raise ValueError('Invalid RPM glibc preflight')
    return spec.replace('@RPM_GLIBC_CHECK@', check.rstrip().replace('%', '%%'))


def digest(file):
    h = hashlib.sha256()
    with file.open('rb') as src:
        for buf in iter(lambda: src.read(1024 * 1024), b''):
            h.update(buf)
    return h.hexdigest()


def version_key(version):
    return tuple(map(int, version.split('.')))


def elf_report(file, name, arch):
    with file.open('rb') as stream:
        header = stream.read(20)
    if header[:4] != b'\x7fELF':
        return None
    if len(header) < 20 or header[4:6] != b'\x02\x01' or struct.unpack_from('<H', header, 18)[0] != ARCHES[arch][1]:
        raise ValueError(f'Wrong ELF architecture: {name}')
    text = subprocess.check_output(['readelf', '-WdlV', file], env=dict(os.environ, LC_ALL='C'), text=True)
    def fields(tag):
        return re.findall(r'\(' + tag + r'\).*?\[(.+?)\]', text)
    needed = fields('NEEDED')
    versions = {}
    # Only version requirements, never exported version definitions or arbitrary strings.
    provider = None
    for line in text.split('Version needs section')[-1].splitlines() if 'Version needs section' in text else []:
        if line.startswith('Version '):
            break
        source = re.search(r'\bFile: (\S+)', line)
        if source:
            provider = source[1]
            versions[provider] = []
        requirement = re.search(r'\bName: (\S+)', line)
        if requirement and provider:
            versions[provider].append(requirement[1])
    for node in [*needed, *versions, *(v for values in versions.values() for v in values)]:
        if not re.fullmatch(r'[a-zA-Z0-9_.+-]+', node):
            raise ValueError(f'Unsafe RPM capability: {node}')
    loader = re.search(r'Requesting program interpreter: ([^]]+)', text)
    if loader and Path(loader[1]).name != ARCHES[arch][2]:
        raise ValueError(f'Wrong loader: {name}')
    highest = {}
    for family in ('GLIBC', 'GLIBCXX', 'CXXABI', 'NSS', 'GCC'):
        found = [node.split('_', 1)[1] for values in versions.values() for node in values
                 if re.fullmatch(family + r'_\d+(?:\.\d+)+', node)]
        if found:
            highest[family] = max(found, key=version_key)
    return dict(path=name, sha256=digest(file), machine=ARCHES[arch][1], interpreter=loader[1] if loader else None,
                needed=needed, soname=fields('SONAME'), rpath=fields('RPATH'), runpath=fields('RUNPATH'),
                versions=versions, highest=highest)


def check_glibc(files):
    # Private nodes and GLIBC_ABI_DT_RELR cannot be compared as dotted versions.
    # The old loader must not be assumed to support these extensions.
    for item in files:
        for versions in item['versions'].values():
            for node in versions:
                if node.startswith('GLIBC_') and not re.fullmatch(r'GLIBC_\d+(?:\.\d+)+', node):
                    raise ValueError(f"Unsupported glibc ABI {node} in {item['path']}")
    minimum = max((f['highest'].get('GLIBC', '0') for f in files), key=version_key, default='0')
    if minimum == '0' or version_key(minimum) > (2, 28):
        raise ValueError(f'Unexpected Linux ABI floor: {minimum}')
    return minimum


def runtime_report(runtime, arch):
    files = []
    for file in sorted(runtime.rglob('*')):
        name = file.relative_to(runtime).as_posix()
        if file.is_symlink() or not (file.is_file() or file.is_dir()) or name.split('/')[0] in ('configs', 'official-plugins'):
            raise ValueError(f'Unmanaged runtime path: {name}')
        if file.is_file():
            report = elf_report(file, name, arch)
            if report:
                files.append(report)
    index = {item['path']: item for item in files}
    required = {'devkit', 'chrome-sandbox', 'chrome_crashpad_handler', 'resources/app.asar.unpacked/xcap.node'}
    if not required <= index.keys() or not index['devkit']['interpreter']:
        raise ValueError('Missing required Electron binaries or XCap')
    capabilities = set()
    for item in files:
        for lib in set(item['needed']) | set(item['versions']):
            if lib in PRIVATE:
                if (lib not in index or lib not in index[lib]['soname'] or '/' in item['path']
                        or '$ORIGIN' not in item['rpath'] + item['runpath'] or lib in item['versions']):
                    raise ValueError(f'Unresolved private library: {lib}')
                continue
            for node in ['', *item['versions'].get(lib, [])]:
                capabilities.add(f'{lib}({node})(64bit)')
    minimum = check_glibc(files)
    return dict(architecture=arch, minimumGlibc=minimum, elfFiles=files, requires=sorted(capabilities),
                targetMachineTested=False, webKitRequired=False)
