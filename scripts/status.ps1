# ERP Agent SaaS — local status (Windows 11 / PowerShell)
#
#   .\scripts\status.ps1 [-ApiPort 8787] [-UiPort 5180]
#
# Read-only: checks the recorded PIDs, ports and /api/health. Does not modify anything.
param(
  [int]$ApiPort = 8787,
  [int]$UiPort = 5180
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $root ".runtime"

function ListenPid([int]$port) {
  $c = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue
  if ($c) { return $c[0].OwningProcess }
  return $null
}

if ((Test-Path (Join-Path $runtime "api.port"))) {
  try { $ApiPort = [int](Get-Content (Join-Path $runtime "api.port") | Select-Object -First 1) } catch { }
}
if ((Test-Path (Join-Path $runtime "ui.port"))) {
  try { $UiPort = [int](Get-Content (Join-Path $runtime "ui.port") | Select-Object -First 1) } catch { }
}

$apiPid = ListenPid $ApiPort
$uiPid = ListenPid $UiPort

Write-Host "==> ERP Agent SaaS status" -ForegroundColor Cyan
Write-Host ("  API port " + $ApiPort + " : " + $(if ($apiPid) { "LISTENING (PID " + $apiPid + ")" } else { "not listening" }))
Write-Host ("  UI  port " + $UiPort + " : " + $(if ($uiPid) { "LISTENING (PID " + $uiPid + ")" } else { "not listening" }))
if ($apiPid) {
  try {
    $h = Invoke-RestMethod -Uri ("http://127.0.0.1:$ApiPort/api/health") -TimeoutSec 3
    Write-Host ("  health   : ok=" + $h.ok + " service=" + $h.service + " version=" + $h.version) -ForegroundColor Green
  } catch {
    Write-Host "  health   : /api/health unreachable (process occupying the port may not be our API)" -ForegroundColor Yellow
  }
}
if (Test-Path $runtime) {
  $files = Get-ChildItem $runtime -File -ErrorAction SilentlyContinue
  if ($files) { Write-Host ("  runtime  : " + $runtime + " (" + ($files.Name -join ", ") + ")") }
}
