# Real install / uninstall / shortcut acceptance for WenCore 0.4.0 (NSIS).
$ErrorActionPreference = 'Stop'
$env:PATH = "D:\Wencore\desktop\.bin;$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin;" + $env:PATH
$root = 'D:\Wencore'
$setup = "$root\desktop\release\WenCore-0.4.0-Setup.exe"
$inst = "$env:LOCALAPPDATA\Programs\WenCore"
$lib = "$env:LOCALAPPDATA\WenCore\Library"
$desk = [Environment]::GetFolderPath('Desktop')
$results = @()
function ok($name, $pass, $detail = '') { $script:results += [pscustomobject]@{name = $name; pass = [bool]$pass; detail = $detail }; $tag = if ($pass) { 'PASS ' } else { 'FAIL ' }; Write-Output ($tag + $name + ' ' + $detail) }

# 1 silent install
Start-Process -FilePath $setup -ArgumentList '/S' -Wait
Start-Sleep -Seconds 3
ok 'install-exe' (Test-Path "$inst\WenCore.exe") $inst
ok 'desktop-shortcut' ((Get-ChildItem $desk -Filter '*WenCore*.lnk').Count -gt 0)
ok 'startmenu-shortcut' ((Get-ChildItem "$env:APPDATA\Microsoft\Windows\Start Menu\Programs" -Recurse -Filter '*WenCore*').Count -gt 0)
ok 'uninstall-registered' (Test-Path "$inst\Uninstall WenCore.exe")

# 2 full interaction acceptance on installed binary (isolated test library)
node "$root\desktop\verify.mjs" "$inst\WenCore.exe"
ok 'installed-verify' ($LASTEXITCODE -eq 0) "exit=$LASTEXITCODE"

# 3 marker doc in REAL library
node "$root\desktop\marker.mjs" create "$inst\WenCore.exe"
ok 'marker-create' ($LASTEXITCODE -eq 0)
$markerDirs = Get-ChildItem $lib -Directory
ok 'library-has-marker' ($markerDirs.Count -ge 1)

# 4 uninstall, library must survive
Start-Process -FilePath "$inst\Uninstall WenCore.exe" -ArgumentList '/S' -Wait
Start-Sleep -Seconds 4
ok 'uninstall-removed-app' (-not (Test-Path "$inst\WenCore.exe"))
ok 'uninstall-retained-library' (Test-Path $lib)
ok 'uninstall-retained-marker' ((Get-ChildItem $lib -Directory).Count -ge 1)
ok 'uninstall-removed-shortcut' ((Get-ChildItem $desk -Filter '*WenCore*.lnk').Count -eq 0)

# 5 reinstall and restore marker
Start-Process -FilePath $setup -ArgumentList '/S' -Wait
Start-Sleep -Seconds 3
node "$root\desktop\marker.mjs" restore "$inst\WenCore.exe"
ok 'reinstall-restore' ($LASTEXITCODE -eq 0)

# 6 launch via desktop shortcut (double-click equivalent), leave window on desktop
$lnk = (Get-ChildItem $desk -Filter '*WenCore*.lnk')[0].FullName
# PS 5.1 Start-Process does not ShellExecute .lnk; explorer.exe resolves the
# shortcut exactly like a desktop double-click.
explorer.exe $lnk
Start-Sleep -Seconds 8
$proc = Get-Process | Where-Object { $_.Path -eq "$inst\WenCore.exe" }
ok 'shortcut-launch-process' ($proc.Count -ge 1)
$log = "$env:APPDATA\WenCore\logs\startup.log"
ok 'startup-log-window-shown' ((Get-Content $log -Raw) -match 'main window shown')

$results | ConvertTo-Json | Set-Content "$root\reports\desktop-install.json"
$failed = @($results | Where-Object { -not $_.pass })
Write-Output ("INSTALL CHECK " + $(if ($failed.Count) { "FAIL $($failed.Count)" } else { "ALL PASS $($results.Count)" }))
exit $failed.Count
