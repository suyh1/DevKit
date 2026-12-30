"""Build only the RPM screenshot addon. Never patch the npm ELF or the host glibc."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tarfile
import tempfile
import urllib.request

from linux_runtime_report import ARCHES, check_glibc, digest, elf_report

ROOT = Path(__file__).resolve().parent.parent
RECIPE = ROOT / 'build/linux/xcap'
# npm node-screenshots 0.2.8 gitHead. Pin the bytes before looking inside the tar.
COMMIT = 'c74c32b1944731eba5d492682e06d4b241ad5cd9'
TARBALL = f'https://codeload.github.com/nashaofu/node-screenshots/tar.gz/{COMMIT}'
SHA256 = '61bddadcb6d3b03485bb1549b7442febcd3b7f7d0eea65eba90b13f76cfa5701'
RUST = '1.94.0'
ZIG = '0.13.0'
SOURCE_FILES = ('build.rs', 'src/async_capture.rs', 'src/image.rs', 'src/lib.rs', 'src/monitor.rs', 'src/window.rs')


def prepare(source, compressed):
    if hashlib.sha256(compressed).hexdigest() != SHA256:
        raise ValueError('Unexpected node-screenshots source SHA-256')
    with tarfile.open(fileobj=io.BytesIO(compressed), mode='r:gz') as archive:
        # Do not extract third-party configuration, git metadata or symlinks.
        for name in SOURCE_FILES:
            member = archive.getmember(f'node-screenshots-{COMMIT}/{name}')
            if not member.isfile():
                raise ValueError('Not a source file: ' + name)
            dest = source / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(archive.extractfile(member).read())
    for name in ('Cargo.toml', 'Cargo.lock'):
        shutil.copyfile(RECIPE / name, source / name)


def check_addon(path, arch):
    elf = elf_report(path, 'resources/app.asar.unpacked/xcap.node', arch)
    if (not elf or elf['interpreter'] or not elf['needed'] or elf['rpath'] or elf['runpath']
            or 'GLIBC' not in elf['highest']):
        raise ValueError('Unexpected XCap ABI or search path, expected glibc <= 2.28')
    check_glibc([elf])
    return elf


def isolate_libraries(source, env):
    # Keep host libc and ld scripts out of Zig's search path. These are
    # link-time references only. RPM resolves their SONAMEs on the target.
    links = source / 'links'
    links.mkdir()
    for library in ('dbus-1', 'xcb', 'xcb-randr'):
        lib_dir = subprocess.check_output(['pkg-config', '--variable=libdir', library],
                                          text=True, env=env).strip()
        lib = (Path(lib_dir) / f'lib{library}.so').resolve(strict=True)
        (links / f'lib{library}.so').symlink_to(lib)
    # libdbus-sys sets PKG_CONFIG_ALLOW_SYSTEM_LIBS and propagates -L to rustc.
    # Redirect the .pc file's libdir too, otherwise newer system libc can win.
    proxy = source / 'target-pkg-config'
    proxy.write_text('#!/bin/sh\nexec pkg-config --define-variable=libdir="$(dirname "$0")/links" "$@"\n')
    proxy.chmod(0o700)
    env['PKG_CONFIG'] = str(proxy)
    search = subprocess.check_output([proxy, '--libs-only-L', 'dbus-1'], text=True,
                                     env=dict(env, PKG_CONFIG_ALLOW_SYSTEM_LIBS='1'))
    if any(option != '-L' + str(links) for option in shlex.split(search)):
        raise ValueError('Unexpected host library search path from pkg-config')


def build(arch, output, archive=None, offline=False):
    machine = ARCHES[arch][0]
    target = f'{machine}-unknown-linux-gnu'
    env = dict(os.environ, RUSTUP_TOOLCHAIN=RUST)
    for command, version in [('rustc', RUST), ('cargo', RUST), ('zig', ZIG)]:
        versions = subprocess.check_output([command, 'version' if command == 'zig' else '--version'],
                                           text=True, env=env).strip().split()
        if version not in versions:
            raise RuntimeError(f'Require {command} {version} to build RPM XCap')
    if archive:
        compressed = archive.read_bytes()
    elif offline:
        raise ValueError('Provide --archive for an offline build')
    else:
        with urllib.request.urlopen(TARBALL, timeout=90) as response:
            compressed = response.read(8 * 1024 * 1024)
    with tempfile.TemporaryDirectory(prefix='devkit-xcap-') as tmp:
        source = Path(tmp)
        prepare(source, compressed)
        # Use the host C toolchain for build scripts. Only the addon links against
        # the glibc 2.28 ABI. No loader, glibc, linker or sysroot goes in the RPM.
        isolate_libraries(source, env)
        linker = source / 'cc'
        linker.write_text('#!/bin/sh\nexec zig cc -target ' + machine +
                          '-linux-gnu.2.28 -L"$(dirname "$0")/links" "$@"\n')
        linker.chmod(0o700)
        home = Path(env.get('CARGO_HOME', Path.home() / '.cargo')).resolve()
        env['RUSTFLAGS'] = f'--remap-path-prefix={home}=/cargo --remap-path-prefix={source}=/source'
        env['CARGO_TARGET_DIR'] = str(source / 'target')
        if offline:
            env['CARGO_NET_OFFLINE'] = 'true'
        subprocess.run(['cargo', 'rustc', '--locked', '--lib', '--release', '--target', target,
                        '--', '-C', 'linker-flavor=gcc', '-C', 'linker=' + str(linker)], cwd=source, env=env, check=True)
        addon = source / 'target' / target / 'release/libnode_screenshots.so'
        elf = check_addon(addon, arch)
        # Caller supplies a private scratch directory. Refuse replacement of any existing path.
        with output.open('xb') as dest, addon.open('rb') as src:
            shutil.copyfileobj(src, dest)
        if digest(output) != elf['sha256']:
            raise RuntimeError('Native module changed during staging')
        return dict(arch=arch, source=COMMIT, rust=RUST, zig=ZIG, lock=digest(RECIPE / 'Cargo.lock'),
                    minimumGlibc=elf['highest']['GLIBC'], sha256=elf['sha256'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('arch', choices=ARCHES)
    parser.add_argument('output', type=Path)
    parser.add_argument('--archive', type=Path)
    parser.add_argument('--offline', action='store_true')
    print(json.dumps(build(**vars(parser.parse_args()))))
