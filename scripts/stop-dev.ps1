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
