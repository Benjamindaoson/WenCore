# WenCore native host — per-user TEST uninstall. Removes only what install.ps1 wrote:
# the two HKCU registry keys and the manifest directory (default
# %LOCALAPPDATA%\WenCore\NativeHostTest). Never touches HKLM or the user library
# (%LOCALAPPDATA%\WenCore\Library is data-authoritative and is NOT removed).
param(
  [string]$ManifestDir = (Join-Path $env:LOCALAPPDATA 'WenCore\NativeHostTest')
)
$ErrorActionPreference = 'Stop'
foreach ($key in @(
  'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.wencore.capture',
  'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.wencore.capture'
)) {
  if (Test-Path $key) { Remove-Item -Path $key -Recurse -Force; Write-Host "removed $key" }
}
# Only remove the directory if it looks like our test install (contains our manifest).
$manifest = Join-Path $ManifestDir 'com.wencore.capture.json'
if (Test-Path $manifest) {
  Remove-Item -Path $ManifestDir -Recurse -Force
  Write-Host "removed $ManifestDir"
} else {
  Write-Host "manifest not found at $manifest; directory left untouched"
}
Write-Host 'Uninstalled. User library (WenCore\Library) untouched.'