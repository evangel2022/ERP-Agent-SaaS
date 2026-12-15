# OSS 0.3.3 (P2): dev bootstrap — runs migrate+seed on the REAL project DB and starts
# real services on 8787/5180. Explicit opt-in required (pass -AllowRealStack).
param([switch]$AllowRealStack)
if (-not $AllowRealStack) { Write-Error "[dev-tools] refused: start-dev.ps1 operates the real DB and real services; pass -AllowRealStack to run."; exit 3 }
# ERP Agent SaaS — start the whole stack locally (Windows PowerShell)
#
#   .\scripts\start-dev.ps1
#
# Starts the API (127.0.0.1:8787) and the UI preview (127.0.0.1:5180) in
# background windows. Run `stop-dev.ps1` to stop both.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$server = Join-Path $root "apps\erp_agent_saas\server"
$ui = Join-Path $root "apps\erp_agent_saas\ui"

Write-Host "==> Building server..." -ForegroundColor Cyan
Push-Location $server
npm run build | Out-Null
Pop-Location

Write-Host "==> Applying migrations + seeding (idempotent)..." -ForegroundColor Cyan
Push-Location $server
node dist/index.js migrate | Out-Null
node dist/index.js seed | Out-Null
Pop-Location

Write-Host "==> Building UI..." -ForegroundColor Cyan
Push-Location $ui
npm run build | Out-Null
Pop-Location

# API
$a = Get-NetTCPConnection -State Listen -LocalPort 8787 -ErrorAction SilentlyContinue
if (-not $a) {
  Start-Process -FilePath "node" -ArgumentList "dist/index.js" -WorkingDirectory $server -WindowStyle Hidden
  Write-Host "  API started  -> http://127.0.0.1:8787"
} else { Write-Host "  API already running on 8787" }

# UI preview
$vite = Join-Path $ui "node_modules\vite\bin\vite.js"
$v = Get-NetTCPConnection -State Listen -LocalPort 5180 -ErrorAction SilentlyContinue
if (-not $v) {
  Start-Process -FilePath "node" -ArgumentList $vite, "preview", "--host", "127.0.0.1", "--port", "5180", "--strictPort" -WorkingDirectory $ui -WindowStyle Hidden
  Write-Host "  UI started   -> http://127.0.0.1:5180"
} else { Write-Host "  UI already running on 5180" }

Start-Sleep -Seconds 2
Write-Host ""
Write-Host "Open: http://127.0.0.1:5180/" -ForegroundColor Green
Write-Host "Login: admin@northwind.local / admin12345"

