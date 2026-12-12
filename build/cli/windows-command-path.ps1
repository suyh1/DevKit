param(
    [ValidateSet('Install', 'Remove')][string]$Action,
    [ValidateSet('CurrentUser', 'all')][string]$Scope,
    [string]$BinDirectory
)
$ErrorActionPreference = 'Stop'

function Update-DevKitCommandPath($EnvironmentKey, $ReceiptKey, [string]$Action, [string]$Directory, [bool]$HasConflict) {
    $directory = [IO.Path]::GetFullPath($Directory).TrimEnd('\')
    $raw = $EnvironmentKey.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $parts = @()
    if ($null -ne $raw) { $parts = @($raw.Split(';')) }
    $added = $ReceiptKey.GetValue($directory)
    if ($Action -eq 'Install') {
        if ($HasConflict -or $directory.Contains(';')) {
            Write-Output "Use the installed command directly: $directory\devkit.cmd plugin list"
            return
        }
        foreach ($part in $parts) {
            $expanded = [Environment]::ExpandEnvironmentVariables($part.Trim().Trim('"')).TrimEnd('\')
            if ($expanded -ieq $directory) { return }
        }
        $next = if ([string]::IsNullOrEmpty($raw)) { $directory } else { $raw + ';' + $directory }
        if ($next.Length -ge 32767) {
            Write-Output "PATH is full. Use $directory\devkit.cmd plugin list"
            return
        }
        # Remember ownership before the registry update so an interrupted install can be retried.
        $ReceiptKey.SetValue($directory, [int]($null -eq $raw), [Microsoft.Win32.RegistryValueKind]::DWord)
    } else {
        if ($null -eq $added) { return }
        $at = [Array]::LastIndexOf($parts, $directory)
        if ($at -ge 0) {
            $kept = [Collections.Generic.List[string]]::new()
            for ($i = 0; $i -lt $parts.Length; $i++) { if ($i -ne $at) { $kept.Add($parts[$i]) } }
            $next = $kept -join ';'
        } else {
            $ReceiptKey.DeleteValue($directory, $false)
            return
        }
    }
    if ($Action -eq 'Remove' -and $added -eq 1 -and $next.Length -eq 0) {
        $EnvironmentKey.DeleteValue('Path', $false)
    } else {
        $kind = if ($null -eq $raw) { [Microsoft.Win32.RegistryValueKind]::ExpandString } else { $EnvironmentKey.GetValueKind('Path') }
        $EnvironmentKey.SetValue('Path', $next, $kind)
    }
    if ($Action -eq 'Remove') { $ReceiptKey.DeleteValue($directory, $false) }
}

# Dot-sourcing exposes the registry operations to the isolated installer fixture.
if ($MyInvocation.InvocationName -eq '.') { return }
$hive = if ($Scope -eq 'all') { [Microsoft.Win32.RegistryHive]::LocalMachine } else { [Microsoft.Win32.RegistryHive]::CurrentUser }
$baseKey = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, [Microsoft.Win32.RegistryView]::Registry64)
$envPath = if ($Scope -eq 'all') { 'SYSTEM\CurrentControlSet\Control\Session Manager\Environment' } else { 'Environment' }
$environmentKey = $baseKey.CreateSubKey($envPath)
$receiptKey = $baseKey.CreateSubKey('Software\DevKit\DesktopCommand')
try {
    $ownCommand = [IO.Path]::Combine($BinDirectory, 'devkit.cmd')
    $conflict = @(Get-Command devkit -CommandType Application -All -ErrorAction SilentlyContinue |
        Where-Object { $_.Source -ine $ownCommand }).Count -gt 0
    Update-DevKitCommandPath $environmentKey $receiptKey $Action $BinDirectory $conflict
} finally {
    $receiptKey.Close()
    $environmentKey.Close()
    $baseKey.Close()
}
