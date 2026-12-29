# WenCore native host — per-user TEST install (no system changes).
# Writes ONLY:
#   HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.wencore.capture
#   HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.wencore.capture
#   <manifest path> (default: %LOCALAPPDATA%\WenCore\NativeHostTest\com.wencore.capture.json)
# Does NOT touch HKLM, services, PATH, firewall, or any browser policy.
# The manifest contains no secrets; session keys never pass through it.
param(
  [string]$ManifestDir = (Join-Path $env:LOCALAPPDATA 'WenCore\NativeHostTest'),
  [string]$NodeExe = '',
  [switch]$ChromeOnly,
  [switch]$EdgeOnly
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$hostScript = Join-Path $here 'host.mjs'
if (-not (Test-Path $hostScript)) { throw "host.mjs not found next to install.ps1" }

# Resolve runtime: explicit NodeExe > installed WenCore/Electron > bundled dev Node > PATH.
# Production uses WenCore's embedded Electron Node (ELECTRON_RUN_AS_NODE=1), so end
# users do not need Node.js or a development environment.
$ElectronExe = ''
if (-not $NodeExe) {
  $installed = Join-Path $env:LOCALAPPDATA 'Programs\WenCore\WenCore.exe'
  $devElectron = Join-Path $here '..\desktop\node_modules\electron\dist\electron.exe'
  if (Test-Path $installed) { $ElectronExe = (Resolve-Path $installed).Path }
  elseif (Test-Path $devElectron) { $ElectronExe = (Resolve-Path $devElectron).Path }
  else {
    $bundled = Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
    if (Test-Path $bundled) { $NodeExe = $bundled }
    else {
    $cmd = Get-Command node -ErrorAction SilentlyContinue
    if ($cmd) { $NodeExe = $cmd.Source } else { throw 'Node not found; pass -NodeExe' }
    }
  }
}
if ($NodeExe) { $NodeExe = (Resolve-Path $NodeExe).Path }

# Launcher cmd next to the manifest (per-user test dir), pointing at repo host.mjs.
New-Item -ItemType Directory -Force -Path $ManifestDir | Out-Null
$launcher = Join-Path $ManifestDir 'wencore-host.cmd'
if ($ElectronExe) {
  if ($ElectronExe -eq (Join-Path $env:LOCALAPPDATA 'Programs\WenCore\WenCore.exe')) {
    $ElectronExe = '%LOCALAPPDATA%\Programs\WenCore\WenCore.exe'
  }
  $launcherBody = "@echo off`r`nset `"ELECTRON_RUN_AS_NODE=1`"`r`n`"$ElectronExe`" `"$hostScript`" %*"
} else {
  if ($NodeExe.StartsWith($env:USERPROFILE, [StringComparison]::OrdinalIgnoreCase)) {
    $NodeExe = '%USERPROFILE%' + $NodeExe.Substring($env:USERPROFILE.Length)
  }
  $launcherBody = "@echo off`r`n`"$NodeExe`" `"$hostScript`" %*"
}
[IO.File]::WriteAllText($launcher, $launcherBody, (New-Object System.Text.UTF8Encoding($false)))

$manifestPath = Join-Path $ManifestDir 'com.wencore.capture.json'
$manifest = @{
  name = 'com.wencore.capture'
  description = 'WenCore capture native messaging host (per-user test install)'
  path = $launcher
  type = 'stdio'
  allowed_origins = @('chrome-extension://nphofclldjadeebjpjkhobmebakijdbn/')
} | ConvertTo-Json -Depth 4
[IO.File]::WriteAllText($manifestPath, $manifest, (New-Object System.Text.UTF8Encoding($false)))

$targets = @()
if (-not $EdgeOnly) { $targets += 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.wencore.capture' }
if (-not $ChromeOnly) { $targets += 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.wencore.capture' }
foreach ($key in $targets) {
  New-Item -Path $key -Force | Out-Null
  Set-ItemProperty -Path $key -Name '(default)' -Value $manifestPath
}
Write-Host "Installed (current user only):"
Write-Host "  manifest: $manifestPath"
Write-Host "  launcher: $launcher"
if ($ElectronExe) { Write-Host "  electron: $ElectronExe" } else { Write-Host "  node:     $NodeExe" }
foreach ($key in $targets) { Write-Host "  registry: $key" }
Write-Host "Load the unpacked extension from: $(Join-Path (Split-Path -Parent $here) 'extension')"
