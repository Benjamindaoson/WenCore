# WPS Writer COM 实机往返（复用 reports/wps-verification.md 与 proto-onlyoffice
# wps-roundtrip.ps1 的已授权验证路径：KWPS.Application/WPS.Application，非 UI 输入合成）。
# 用法：powershell -ExecutionPolicy Bypass -File office/wps/roundtrip.ps1 -Input a.docx -Output b.docx -Report r.json
# 只做 打开→读取结构→InsertAfter 修改→SaveAs2→关闭。不触碰用户私人资料；输入输出均为测试副本。
param(
  [Parameter(Mandatory=$true)][string]$Input,
  [Parameter(Mandatory=$true)][string]$Output,
  [Parameter(Mandatory=$true)][string]$Report,
  [string]$Marker = '【WenCore WPS 往返验证】'
)
$ErrorActionPreference = 'Stop'
$app = $null
$doc = $null
$result = [ordered]@{ input = $Input; output = $Output; opened = $false; modified = $false; saved = $false; progid = $null }
try {
  foreach ($progid in @('KWPS.Application', 'WPS.Application')) {
    try { $app = New-Object -ComObject $progid; $result.progid = $progid; break } catch { }
  }
  if ($null -eq $app) { throw 'WPS Writer COM ProgID unavailable (KWPS.Application/WPS.Application)' }
  $app.Visible = $false
  $app.DisplayAlerts = 0
  $doc = $app.Documents.Open($Input, $false, $false)
  $result.opened = $true
  $result.paragraphs = $doc.Paragraphs.Count
  $result.tables = $doc.Tables.Count
  try { $result.omaths = $doc.OMaths.Count } catch { $result.omaths = 'UNAVAILABLE' }
  try { $result.inlineshapes = $doc.InlineShapes.Count } catch { $result.inlineshapes = 'UNAVAILABLE' }
  $doc.Content.InsertAfter("`r" + $Marker)
  if ($doc.Tables.Count -ge 1) {
    $doc.Tables.Item(1).Cell(1, 1).Range.InsertAfter('改')
    $result.tableEdited = $true
  }
  $result.modified = $true
  $doc.SaveAs2($Output, 12)
  $result.saved = $true
  $doc.Close($false)
  $doc = $null
  $app.Quit()
  $app = $null
  $result.ok = $true
} catch {
  $result.ok = $false
  $result.error = $_.Exception.Message
} finally {
  if ($null -ne $doc) { try { $doc.Close($false) } catch { } }
  if ($null -ne $app) { try { $app.Quit() } catch { } }
  $result | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $Report -Encoding UTF8
}
if (-not $result.ok) { exit 1 }