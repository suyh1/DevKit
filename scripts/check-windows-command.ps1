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
$launcher = Join-Path $destination 'bin/devkit.cmd'
$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
if ((Get-Command devkit -CommandType Application).Source -ine $launcher) { throw 'The installer did not register devkit.cmd' }
$catalog = devkit plugin list --json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $catalog.Count -ne 5) { throw 'Unexpected installed plugin catalog' }
$uninstaller = Get-ChildItem -LiteralPath $destination -Filter 'Uninstall*.exe' | Select-Object -First 1
$process = Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S /currentuser' -WindowStyle Hidden -Wait -PassThru
if ($process.ExitCode -ne 0 -or (Test-Path -LiteralPath $launcher)) { throw 'Uninstall failed' }
if ([Environment]::GetEnvironmentVariable('Path','User') -cne $prior) { throw 'The installer left changes in the user PATH' }
