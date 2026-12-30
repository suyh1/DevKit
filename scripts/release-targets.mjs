// The build planner runs before npm ci. Keep this module dependency-free.
// Local build commands cover every supported desktop, even for a partial release.
export function desktopTargets(version) {
  return [
    { platform: 'win32', arch: 'x64', format: 'nsis', folder: 'windows-x64', name: `DevKit_${version}_x64-setup.exe` },
    { platform: 'linux', arch: 'x64', format: 'deb', folder: 'linux-x64', name: `DevKit_${version}-1_amd64.deb` },
    { platform: 'linux', arch: 'arm64', format: 'deb', folder: 'linux-arm64', name: `DevKit_${version}-1_arm64.deb` },
    { platform: 'darwin', arch: 'arm64', format: 'dmg', folder: 'macos-arm64', name: `DevKit_${version}_arm64.dmg` },
    { platform: 'linux', arch: 'x64', format: 'rpm', folder: 'linux-x64-rpm', name: `DevKit-${version}-1.x86_64.rpm` },
    { platform: 'linux', arch: 'arm64', format: 'rpm', folder: 'linux-arm64-rpm', name: `DevKit-${version}-1.aarch64.rpm` },
  ];
}

export function releaseTargets(version) {
  const targets = desktopTargets(version);
  // Neither macOS runner pool was available for 4.2.4. Other versions require a DMG.
  return version === '4.2.4' ? targets.filter(target => target.platform !== 'darwin') : targets;
}
