# Tests the watchdog's "running but not answering" restart (run-host.ps1
# Test-ServerAnswers) and the time-limited path check, without touching the
# real server: a stand-in server on port 3999 that accepts connections and
# never answers, like the 2026-12-03 freeze.
#   powershell -File scripts\windows\test-watchdog-health.ps1
$ErrorActionPreference = 'Stop'
$src = Get-Content (Join-Path $PSScriptRoot 'run-host.ps1') -Raw
$ast = [System.Management.Automation.Language.Parser]::ParseInput($src, [ref]$null, [ref]$null)
$fns = $ast.FindAll({ $args[0] -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $args[0].Name -in 'Test-ServerAnswers', 'Test-PathWithin' }, $true)
foreach ($f in $fns) { . ([scriptblock]::Create($f.Extent.Text)) }

$failed = 0
function Check($ok, $what) { if ($ok) { "PASS  $what" } else { "FAIL  $what"; $script:failed++ } }
$said = New-Object System.Collections.ArrayList
function Say($m) { [void]$said.Add($m) }

$hang = Start-Process node -ArgumentList '-e', "require('net').createServer(()=>{}).listen(3999)" -PassThru -WindowStyle Hidden
Start-Sleep 2
$cfg = [pscustomobject]@{ healthUrl = 'http://127.0.0.1:3999/api/health' }
$procs = @{ server = $hang }
$healthMisses = 0
# The stand-in counts as up for 3+ minutes.
Add-Member -InputObject $hang -NotePropertyName StartTime -NotePropertyValue (Get-Date).AddMinutes(-5) -Force
try {
  for ($i = 1; $i -le 4; $i++) { $healthCheckedAt = [datetime]::MinValue; Test-ServerAnswers }
  Start-Sleep 1
  Check ($hang.HasExited) "a server that never answers is restarted after 4 missed checks"
  Check (($said | Where-Object { $_ -match 'restarting it' }).Count -eq 1) "and the watchdog log says so"

  $ok = Start-Process node -ArgumentList '-e', "require('http').createServer((q,s)=>s.end('ok')).listen(3999)" -PassThru -WindowStyle Hidden
  Start-Sleep 2
  $procs = @{ server = $ok }
  Add-Member -InputObject $ok -NotePropertyName StartTime -NotePropertyValue (Get-Date).AddMinutes(-5) -Force
  $said.Clear(); $healthMisses = 0
  for ($i = 1; $i -le 6; $i++) { $healthCheckedAt = [datetime]::MinValue; Test-ServerAnswers }
  Check (-not $ok.HasExited -and $said.Count -eq 0) "a server that answers is left alone"
  $ok.Kill()

  $young = Start-Process node -ArgumentList '-e', "setTimeout(()=>{},60000)" -PassThru -WindowStyle Hidden
  $procs = @{ server = $young }
  for ($i = 1; $i -le 6; $i++) { $healthCheckedAt = [datetime]::MinValue; Test-ServerAnswers }
  Check (-not $young.HasExited) "a server still starting (under 3 minutes) is not checked"
  $young.Kill()

  $t = Get-Date
  Check ((Test-PathWithin $env:TEMP 10) -eq $true) "the time-limited path check sees a folder that exists"
  Check ((Test-PathWithin 'Q:\no\such\folder' 10) -eq $false) "and one that doesn't"
  Check (((Get-Date) - $t).TotalSeconds -lt 20) "within its time limits"
  # A path that answers too slowly is unknown ($null), never "missing" (the
  # 2026-12-04 mistake that restarted Google Drive 8 times). A 1-second limit
  # against a job that can't even start in that time stands in for a slow drive.
  $slow = Test-PathWithin $env:TEMP 0
  Check ($null -eq $slow) "a path that doesn't answer in time counts as unknown, not missing"
} finally {
  if (-not $hang.HasExited) { $hang.Kill() }
}
if ($failed) { "$failed check(s) failed"; exit 1 } else { 'all checks passed' }
