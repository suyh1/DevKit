import os
from pathlib import Path
import platform
import runpy
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from linux_runtime_report import ARCHES, elf_report, runtime_report

ROOT = Path(__file__).resolve().parent.parent
SPEC = (ROOT / 'build/linux/devkit.spec.in').read_text()


class RpmPolicy(unittest.TestCase):
    def test_native_version_nodes_and_architecture(self):
        arch = next(key for key, value in ARCHES.items() if value[0] == platform.machine())
        report = elf_report(Path('/bin/ls'), 'ls', arch)
        self.assertIn('libc.so.6', report['versions'])
        self.assertIn('GLIBC', report['highest'])
        self.assertEqual(Path(report['interpreter']).name, ARCHES[arch][2])
        with self.assertRaisesRegex(ValueError, 'architecture'):
            elf_report(Path('/bin/ls'), 'ls', 'arm64' if arch == 'x64' else 'x64')

    def test_source_build_rejects_changed_archive_and_unexpected_abi(self):
        build = runpy.run_path(str(ROOT / 'scripts/build-rpm-xcap.py'))
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                build['prepare'](Path(folder), b'unverified source')
            self.assertEqual(list(Path(folder).iterdir()), [])
        addon = dict(path='xcap.node', versions={'libc.so.6': ['GLIBC_2.28']}, interpreter=None, needed=['libc.so.6'], rpath=[], runpath=[], highest={'GLIBC': '2.28'})
        check = build['check_addon']
        for variant in ({'versions': {'libc.so.6': ['GLIBC_ABI_DT_RELR']}},
                        {'versions': {'libc.so.6': ['GLIBC_PRIVATE']}}, {'highest': {'GLIBC': '2.30'}}, {'rpath': ['/tmp']},
                        {'highest': {}}, {'interpreter': 'ld.so'}, {'needed': []}, {}):
            with patch.dict(check.__globals__, elf_report=lambda *_: {**addon, **variant}):
                if variant:
                    with self.assertRaisesRegex(ValueError, 'ABI'):
                        check('sample', 'arm64')
                else:
                    self.assertEqual(check('sample', 'x64'), addon)

    @unittest.skipUnless(shutil.which('pkg-config'), 'pkg-config required')
    def test_pkg_config_cannot_expose_host_libc_to_the_addon_linker(self):
        build = runpy.run_path(str(ROOT / 'scripts/build-rpm-xcap.py'))
        with tempfile.TemporaryDirectory() as root:
            source = Path(root)
            host = source / 'system'
            host.mkdir()
            (host / 'libc.so').touch()
            for lib in ('dbus-1', 'xcb', 'xcb-randr'):
                (host / f'lib{lib}.so').touch()
                (host / f'{lib}.pc').write_text(
                    f'libdir={host}\nName: {lib}\nDescription: fixture\nVersion: 1.6\n'
                    'Libs: -L${libdir} -l' + lib + '\n')
            env = dict(os.environ, PKG_CONFIG_LIBDIR=str(host), PKG_CONFIG_PATH='', PKG_CONFIG_ALLOW_SYSTEM_LIBS='1')
            build['isolate_libraries'](source, env)
            flags = subprocess.check_output([env['PKG_CONFIG'], '--libs', 'dbus-1'], text=True, env=env)
            self.assertIn('-L' + str(source / 'links'), flags)
            self.assertNotIn(str(host), flags)
            self.assertFalse((source / 'links/libc.so').exists())
            self.assertEqual((source / 'links/libdbus-1.so').resolve(strict=True), host / 'libdbus-1.so')

    def test_prebuilt_npm_addon_requires_newer_glibc(self):
        build = runpy.run_path(str(ROOT / 'scripts/build-rpm-xcap.py'))
        arch = next(key for key, value in ARCHES.items() if value[0] == platform.machine())
        name = 'node-screenshots-linux-' + arch + '-gnu'
        path = ROOT / 'node_modules' / name / ('node-screenshots.linux-' + arch + '-gnu.node')
        if not path.exists():
            self.skipTest('npm Linux screenshot addon not installed')
        with self.assertRaisesRegex(ValueError, 'ABI'):
            build['check_addon'](path, arch)

    def test_disallow_user_data_and_symlinks(self):
        for name in ['configs', 'official-plugins', 'link']:
            with tempfile.TemporaryDirectory() as directory:
                test = Path(directory) / name
                if name == 'link':
                    test.symlink_to('/bin/ls')
                else:
                    test.mkdir()
                with self.assertRaisesRegex(ValueError, 'Unmanaged'):
                    runtime_report(test.parent, 'x64')

    def test_invalid_target_stops_before_build(self):
        make = runpy.run_path(str(ROOT / 'scripts/make-rpm.py'))['build_package']
        for version, arch in [('1.0.0-rc', 'arm64'), ('1.0.0', 'i386'), ('../0.0.0', 'x64')]:
            with self.assertRaises(ValueError):
                make(ROOT, version, arch)
        self.assertNotIn('AutoReqProv: no', SPEC)
        self.assertNotIn('--no-sandbox', SPEC)
        self.assertIn('%attr(4755,root,root) /opt/devkit/chrome-sandbox', SPEC)
        self.assertNotIn('%postun', SPEC)

    def test_transaction_scripts_with_isolated_paths(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            app = root / 'opt/devkit'
            app.mkdir(parents=True)
            def script(phase, end):
                return (SPEC.split('\n%' + phase + '\n')[1].split('\n%' + end)[0].replace('%%', '%')
                        .replace('/var/lib/dpkg/status', folder + '/status').replace('/opt', folder + '/opt')
                        .replace('/usr/', folder + '/usr/').replace('/proc/', folder + '/proc/')
                        .replace('$(stat -c %u ', '$(printf 0; : '))
            def run(phase, success, records='aarch64 2.34'):
                tools = """
rpm() {
  case "$1" in
    --eval) echo aarch64 ;;
    -q) printf '%s\\n' "$RECORDS" ;;
    -qf) return 1 ;;
    *) exit 1 ;;
  esac
}
getconf() { echo 'glibc 2.34'; }
"""
                cmd = script('pre', 'post') if phase == 'pre' else script('post', 'files')
                result = subprocess.run(['sh', '-c', tools + cmd, 'devkit', '1'], capture_output=True,
                                        env={'PATH': os.environ['PATH'], 'LC_ALL': 'C', 'RECORDS': records})
                self.assertEqual(result.returncode == 0, success, result.stderr)
            run('pre', False, 'aarch64 2.28')
            run('pre', False, 'aarch64 2.34\naarch64 2.28')
            run('pre', True, 'aarch64 2.34\nx86_64 2.28')
            for directory in (app.parent, app):
                for mode in (0o777, 0o775, 0o757):
                    directory.chmod(mode)
                    run('pre', False)
                directory.chmod(0o755)
            run('pre', True)
            run('post', True)
            self.assertEqual((app / 'configs').stat().st_mode & 0o777, 0o700)
            marker = app / 'official-plugins/original'
            marker.write_text('keep')
            run('pre', True)
            run('post', True)
            self.assertEqual(marker.read_text(), 'keep')
            for state in ('unpacked', 'half-installed', 'half-configured', 'installed', 'config-files'):
                (root / 'status').write_text('Package: devkit\nStatus: install ok ' + state + '\n')
                run('pre', False)
            (root / 'status').write_text('Package: devkit\n')
            run('pre', False)
            (root / 'status').write_text('Package: devkit\nStatus: deinstall ok not-installed\n')
            run('pre', True)
            (root / 'status').unlink()
            (root / 'usr/bin').mkdir(parents=True)
            command = root / 'usr/bin/devkit'
            command.write_text('untouched')
            run('pre', False)
            self.assertEqual(command.read_text(), 'untouched')
            command.unlink()
            (app / 'configs').rmdir()
            (app / 'configs').symlink_to(root)
            run('pre', False)


if __name__ == '__main__':
    unittest.main()
