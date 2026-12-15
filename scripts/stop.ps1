# ERP Agent SaaS — one-click local stop (Windows 11 / PowerShell)
#
#   .\scripts\stop.ps1
#   .\scripts\stop.ps1 -Force   # stop even if command line cannot be verified
#
# Safety:
#   • Only stops processes recorded in .runtime/*.pid by start.ps1 AND whose
#     command line matches this product (node dist/index.js or vite preview).
#   • Never touches other processes, never kills by port alone.
#   • Does not touch the DB or any user data.
param([switch]$Force)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $root ".runtime"

function Stop-One([string]$name, [string]$matchRegex) {
  $pidFile = Join-Path $runtime ("$name.pid")
  if (-not (Test-Path $pidFile)) { Write-Host "  ${name}: no PID file (not started by scripts/start.ps1)"; return }
  $procId = (Get-Content -LiteralPath $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
  if (-not $procId) { Write-Host "  ${name}: empty PID file"; Remove-Item $pidFile -Force; return }
  $proc = Get-Process -Id ([int]$procId) -ErrorAction SilentlyContinue
  if (-not $proc) { Write-Host "  ${name}: PID $procId not running (stale record) — removing PID file"; Remove-Item $pidFile -Force -ErrorAction SilentlyContinue; return }
  $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId=$procId" -ErrorAction SilentlyContinue).CommandLine
  if (-not $Force) {
    if (-not $cmd -or ($cmd -notmatch $matchRegex)) {
      Write-Host "  ${name}: PID $procId command line does not match this product — REFUSING to stop." -ForegroundColor Yellow
      Write-Host "         (cmd: $cmd)"
      return
    }
  }
  Stop-Process -Id ([int]$procId) -Force
  Write-Host "  ${name}: stopped PID $procId" -ForegroundColor Green
  Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
  Remove-Item (Join-Path $runtime ("$name.port")) -Force -ErrorAction SilentlyContinue
}

Write-Host "==> stopping ERP Agent SaaS (only PIDs recorded in .runtime/)..." -ForegroundColor Cyan
Stop-One "ui" "vite|preview"
Stop-One "api" "dist[\\/]index\.js"
if (Test-Path $runtime) {
  Get-ChildItem $runtime -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '\.pid$' } | ForEach-Object {
    if (-not (Test-Path (Join-Path $runtime $_.Name))) { }
  }
}
Write-Host "Done. (If a service was started outside scripts/start.ps1 it is intentionally left untouched.)"

