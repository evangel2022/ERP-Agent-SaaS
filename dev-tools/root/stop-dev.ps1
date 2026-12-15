# OSS 0.3.3 (P2): dev tool — stops the REAL local services on 8787/5180.
# Explicit opt-in required (pass -AllowRealStack).
param([switch]$AllowRealStack)
if (-not $AllowRealStack) { Write-Error "[dev-tools] refused: stop-dev.ps1 stops the real local services; pass -AllowRealStack to run."; exit 3 }
# ERP Agent SaaS — stop the local stack
$ports = 8787, 5180
foreach ($port in $ports) {
  $conn = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue
  if ($conn) {
    $procId = $conn[0].OwningProcess
    $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId=$procId" -ErrorAction SilentlyContinue).CommandLine
    if ($cmd -match 'dist[\\/]index\.js' -or $cmd -match 'vite\.js') {
      Stop-Process -Id $procId -Force
      Write-Host "  stopped PID $procId on port $port"
    } else {
      Write-Host "  WARNING: port $port held by an unrelated process ($procId) — not stopping"
    }
  } else {
    Write-Host "  port $port is free"
  }
}

