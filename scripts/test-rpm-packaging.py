import os
from pathlib import Path
import platform
import runpy
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from linux_runtime_report import ARCHES, digest, elf_report, rpm_spec_template, runtime_report

ROOT = Path(__file__).resolve().parent.parent
SPEC = rpm_spec_template(ROOT)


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

    def test_package_verifier_checks_actual_installer(self):
        check = runpy.run_path(str(ROOT / 'scripts/verify-rpm.py'))['check_preinstall']
        pre = SPEC.split('\n%pre\n')[1].split('\n%post\n')[0].replace('%%', '%')
        requires = {'/usr/bin/sha256sum'}
        check(pre, requires)
        for body, dependencies in [(pre, set()), (pre.replace('\ncheck_rpm_glibc\n', '\n'), requires),
                                   (pre.replace('%{FILEDIGESTS}', '%%{FILEDIGESTS}'), requires)]:
            with self.assertRaisesRegex(ValueError, 'pre-install'):
                check(body, dependencies)

    def test_glibc_preflight(self):
        """Run the same cases through the standalone script and the RPM preflight."""
        shell = r"""
rpm() {
  case "$1" in
    --eval) printf '%s\n' "$CPU" ;;
    -q)
      case "$4" in
        *FILEDIGESTS*) printf '%s\n' "$FILES" ;;
        *) printf '%s\n' "$RECORDS" ;;
      esac ;;
    *) return 1 ;;
  esac
}
getconf() {
  if [ "${LD_TRACE_LOADED_OBJECTS:-}" = 1 ]; then printf '%s\n' "$TRACE"
  else printf '%s\n' "$RUNTIME"; fi
}
"""
        pre = SPEC.split('\n%pre\n')[1].split('if [ -e /var/lib/dpkg/status ]')[0].replace('%%', '%')
        diagnostic = (ROOT / 'scripts/check-kylin.sh').read_text()
        with tempfile.TemporaryDirectory() as folder:
            def check(ok, message='', **updates):
                env = dict(defaults, **updates)
                for name, cmd in [('rpm', pre), ('diagnostic', diagnostic)]:
                    with self.subTest(entrypoint=name, records=env['RECORDS'], runtime=env['RUNTIME'], message=message):
                        script = shell + cmd.replace('interp=/lib', f'interp={folder}/lib')
                        result = subprocess.run(['sh', '-c', script, 'test', '--rpm-preflight'],
                                                env=env, capture_output=True, text=True)
                        self.assertEqual(result.returncode, 0 if ok else 1, result.stderr)
                        self.assertIn(message, result.stderr)
                        if ok:
                            self.assertEqual('WARNING' in result.stderr, bool(message))
                            self.assertEqual('verified glibc-' in result.stderr, bool(message))

            for cpu, interp in [('aarch64', 'lib/ld-linux-aarch64.so.1'), ('x86_64', 'lib64/ld-linux-x86-64.so.2')]:
                loader = Path(folder, interp)
                loader.parent.mkdir(exist_ok=True)
                loader.write_bytes(b'loader')
                libc = loader.with_name('libc.so.6')
                libc.write_bytes(b'libc')
                trace = f'libc.so.6 => {libc} (0x01)\n{loader} (0x02)'
                records = f'{cpu} 2.28\n{cpu} 2.34'
                old = f'pkg {cpu} 2.28 98.p02.ky10'
                active = f'pkg {cpu} 2.34 100.el9_4.2'
                libc_entry, ld_entry = f'{digest(libc)} {libc}', f'{digest(loader)} {loader}'
                both = libc_entry + '\n' + ld_entry
                defaults = dict(PATH=os.environ['PATH'], LC_ALL='C', CPU=cpu, RUNTIME='glibc 2.34',
                                RECORDS=records, TRACE=trace, FILES=f'{old}\n{active}\n{both}')
                check(True, 'WARNING')
                check(True, 'WARNING', RECORDS=f'{cpu} 2.34\n{cpu} 2.28', FILES=f'{active}\n{both}\n{old}')
                check(True, 'WARNING', RECORDS=f'{cpu} 2.34\n{cpu} 2.34')
                check(True, 'WARNING', RUNTIME='glibc 2.28', FILES=f'{old}\n{both}\n{active}')
                check(True, RECORDS=f'i686 2.28\n{cpu} 2.34', TRACE='', FILES='')
                check(True, RECORDS=f'{cpu} 2.28', RUNTIME='glibc 2.28')
                check(False, 'no ' + cpu, RECORDS=f'{cpu} 2.28\ni686 2.34')
                check(False, 'no ' + cpu, RECORDS=f'{cpu} 2.3', RUNTIME='glibc 2.30')
                for invalid in ['2.9', '2.27', '2.34extra', '2.34\nglibc 2.28', 'unknown']:
                    check(False, 'expected glibc', RUNTIME='glibc ' + invalid, RECORDS=f'{cpu} {invalid}')
                check(False, 'cannot identify', TRACE='')
                check(False, 'cannot identify', TRACE=trace + '\n' + trace)
                check(False, 'differs', TRACE=trace.replace(str(loader), '/unrelated/ld.so'))
                # Both hashes exist, but no individual record contains both.
                check(False, 'cannot verify', FILES=f'{active}\n{libc_entry}\npkg {cpu} 2.34 alt\n{ld_entry}')
                check(False, 'cannot verify', FILES=f'{old}\n{both}\n{active}')
                check(False, 'cannot verify', FILES=f'pkg i686 2.34 other\n{both}')
                check(False, 'cannot verify', FILES='')
                libc.write_bytes(b'modified')
                check(False, 'cannot verify')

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
            # Multiple records with no loader evidence must still fail.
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
