$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'The NSIS installer check requires a disposable GitHub-hosted Windows runner.'
}
$setup = Get-ChildItem -Path 'artifacts/windows-x64/*-setup.exe' | Select-Object -First 1
$destination = Join-Path $env:RUNNER_TEMP 'DevKit command test'
$env:DEVKIT_PREVIEW_PROFILE = Join-Path $env:RUNNER_TEMP 'DevKit command profile'
$prior = [Environment]::GetEnvironmentVariable('Path', 'User')
if (Test-Path -LiteralPath $destination) { throw 'Expected a new installation directory' }
$process = Start-Process -FilePath $setup.FullName -ArgumentList "/S /currentuser /D=$destination" -WindowStyle Hidden -Wait -PassThru
if ($process.ExitCode -ne 0) { throw "Installer failed with code $($process.ExitCode)" }
# Exercise replacement of a populated installation, including a language file
# which no longer ships, on the disposable runner only.
$configs = Join-Path $destination 'configs'
[void][IO.Directory]::CreateDirectory($configs)
$saved = Join-Path $configs 'saved.txt'
$plugins = Join-Path $destination 'official-plugins'
[void][IO.Directory]::CreateDirectory($plugins)
$installedPlugin = Join-Path $plugins 'preserve.txt'
[IO.File]::WriteAllText($installedPlugin, 'installed data')
$obsolete = Join-Path $destination 'locales/fr.pak'
[IO.File]::WriteAllText($saved, 'preserve across updates')
[IO.File]::WriteAllText($obsolete, 'previous locale')
$process = Start-Process -FilePath $setup.FullName -ArgumentList "/S /currentuser /D=$destination" -WindowStyle Hidden -Wait -PassThru
if ($process.ExitCode -ne 0 -or (Test-Path -LiteralPath $obsolete) -or [IO.File]::ReadAllText($saved) -ne 'preserve across updates') {
    throw 'Installer replacement left old resources or lost configuration'
}
if ([IO.File]::ReadAllText($installedPlugin) -ne 'installed data') { throw 'Upgrade removed plugin data' }
$launcher = Join-Path $destination 'bin/devkit.cmd'
$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
if ((Get-Command devkit -CommandType Application).Source -ine $launcher) { throw 'The installer did not register devkit.cmd' }
node scripts/check-installed-offline.mjs $launcher
if ($LASTEXITCODE -ne 0) { throw 'Installed offline command verification failed' }
devkit plugin list --json | node scripts/check-plugin-list.mjs
if ($LASTEXITCODE -ne 0) { throw 'Unexpected installed plugin catalog' }
$env:ELECTRON_RUN_AS_NODE = '1'
try {
    & (Join-Path $destination 'devkit.exe') scripts/check-installed-desktop.mjs | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Packaged desktop ZIP verification failed' }
} finally {
    Remove-Item Env:ELECTRON_RUN_AS_NODE
}
$uninstaller = Get-ChildItem -LiteralPath $destination -Filter 'Uninstall*.exe' | Select-Object -First 1
$process = Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S /currentuser' -WindowStyle Hidden -Wait -PassThru
if ($process.ExitCode -ne 0 -or (Test-Path -LiteralPath $launcher)) { throw 'Uninstall failed' }
if ([IO.File]::ReadAllText($installedPlugin) -ne 'installed data') { throw 'Uninstall removed plugin data' }
if ([IO.File]::ReadAllText($saved) -ne 'preserve across updates') { throw 'Uninstall removed configuration' }
if ([Environment]::GetEnvironmentVariable('Path','User') -cne $prior) { throw 'The installer left changes in the user PATH' }
