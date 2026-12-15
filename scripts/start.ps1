# ERP Agent SaaS — one-click local start (Windows 11 / PowerShell)
#
#   .\scripts\start.ps1                  # API 127.0.0.1:8787, UI 127.0.0.1:5180
#   .\scripts\start.ps1 -ApiPort 8888 -UiPort 5280
#   .\scripts\start.ps1 -NoBuild         # skip build if dist already exists
#   .\scripts\start.ps1 -DbPath C:\temp\trial.db   # trial run with an isolated DB
#
# Safety:
#   • NEVER kills or replaces an existing process on the port. If a port is
#     already held it refuses with the owning PID; choose other -ApiPort/-UiPort.
#   • If the API (and UI) of this product are ALREADY running on those ports,
#     the script simply reports status and exits — it does NOT rebuild or
#     migrate then (so it can never re-migrate a database of an already-running
#     instance).
#   • Only records PIDs it started itself (in .runtime/) so stop.ps1 can stop
#     exactly those processes.
#   • Does NOT change the real database unless you are starting a new instance;
#     use -DbPath to point at an isolated database for a trial run.
#   • This is the operator script for local running. For tests use `npm test`
#     / `node scripts/e2e-check.mjs` which enforce an isolated temp DB.
param(
  [int]$ApiPort = 8787,
  [int]$UiPort = 5180,
  [switch]$NoBuild,
  [switch]$SkipSeed,
  [string]$DbPath = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$server = Join-Path $root "apps\erp_agent_saas\server"
$ui = Join-Path $root "apps\erp_agent_saas\ui"
$runtime = Join-Path $root ".runtime"
New-Item -ItemType Directory -Force -Path $runtime | Out-Null

function Fail([string]$msg) { Write-Host "ERROR: $msg" -ForegroundColor Red; exit 1 }
function ListenPid([int]$port) {
  $c = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue
  if ($c) { return $c[0].OwningProcess }
  return $null
}
function CmdLine([int]$procId) {
  return (Get-CimInstance Win32_Process -Filter "ProcessId=$procId" -ErrorAction SilentlyContinue).CommandLine
}
function IsOurApi([int]$procId) {
  $cl = CmdLine $procId
  if (-not $cl) { return $false }
  return ($cl -match 'dist[\\/]index\.js')
}
function IsOurUi([int]$procId) {
  $cl = CmdLine $procId
  if (-not $cl) { return $false }
  return ($cl -match 'vite\.js' -or $cl -match 'vite\s+preview')
}
function ApiHealth([int]$port) {
  try { return Invoke-RestMethod -Uri ("http://127.0.0.1:$port/api/health") -TimeoutSec 2 } catch { return $null }
}

# ---- 1. environment preflight ------------------------------------------------
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Fail "Node.js not found. Install Node.js >= 22.5 from https://nodejs.org/" }
$nodeVer = (& node -v).TrimStart("v")
if ([version]($nodeVer.Split("-")[0]) -lt [version]"22.5.0") { Fail "Node.js >= 22.5 required (found v$nodeVer)." }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { Fail "npm not found." }

foreach ($p in @($ApiPort, $UiPort)) { if ($p -lt 1 -or $p -gt 65535) { Fail "invalid port $p" } }
if ($ApiPort -eq $UiPort) { Fail "ApiPort and UiPort must differ." }

# ---- 2. port checks (never steal a port; never re-migrate an existing instance)
$apiPid = ListenPid $ApiPort
$uiPid = ListenPid $UiPort
$apiOurs = $false; $uiOurs = $false
if ($apiPid) { $apiOurs = IsOurApi $apiPid }
if ($uiPid) { $uiOurs = IsOurUi $uiPid }

if ($apiPid -and -not $apiOurs) {
  Fail "port $ApiPort is already in use by PID $apiPid (not an ERP Agent SaaS API). Choose another -ApiPort (e.g. -ApiPort 8888) or stop that process yourself. This script will NOT kill it."
}
if ($uiPid -and -not $uiOurs) {
  Fail "port $UiPort is already in use by PID $uiPid (not an ERP Agent SaaS UI). Choose another -UiPort (e.g. -UiPort 5280). This script will NOT kill it."
}

if ($apiPid -and $apiOurs) {
  $h = ApiHealth $ApiPort
  if ($h -and $h.ok) {
    Write-Host ("[ok] API already running on " + $ApiPort + " (PID " + $apiPid + ", version " + $h.version + ") — NOT rebuilding/migrating.") -ForegroundColor Green
    if ($uiPid -and $uiOurs) { Write-Host ("[ok] UI already running on " + $UiPort + " (PID " + $uiPid + ").") -ForegroundColor Green }
    else { Write-Host ("     UI not running on " + $UiPort + " — start it with: cd apps/erp_agent_saas/ui; npx vite preview --host 127.0.0.1 --port " + $UiPort) }
    Write-Host ("Open UI: http://127.0.0.1:" + $UiPort + "/")
    Write-Host "Stop: .\scripts\stop.ps1"
    exit 0
  }
  # process looks like our API but health unreachable — do not touch it
  Fail "port $ApiPort is held by PID $apiPid (looks like an ERP Agent SaaS API) but /api/health is not reachable. Not modifying it; inspect it manually or choose another -ApiPort."
}

# ---- 3. DB path selection ---------------------------------------------------
if ($DbPath -ne "") {
  $env:DB_PATH = $DbPath
  Write-Host ("  Using custom DB_PATH: " + $DbPath)
} else {
  Remove-Item Env:DB_PATH -ErrorAction SilentlyContinue
}

# ---- 4. install/build -------------------------------------------------------
if (-not (Test-Path (Join-Path $server "node_modules"))) {
  Write-Host "==> npm install (server)..." -ForegroundColor Cyan
  Push-Location $server; npm install --no-audit --no-fund; Pop-Location
}
if (-not (Test-Path (Join-Path $ui "node_modules"))) {
  Write-Host "==> npm install (ui)..." -ForegroundColor Cyan
  Push-Location $ui; npm install --no-audit --no-fund; Pop-Location
}
if (-not $NoBuild -or -not (Test-Path (Join-Path $server "dist\index.js"))) {
  Write-Host "==> build server..." -ForegroundColor Cyan
  Push-Location $server; npm run build | Out-Null; Pop-Location
}
if (-not $NoBuild -or -not (Test-Path (Join-Path $ui "dist\index.html"))) {
  Write-Host "==> build ui..." -ForegroundColor Cyan
  Push-Location $ui; npm run build | Out-Null; Pop-Location
}

# ---- 5. migrate + seed (idempotent) -----------------------------------------
Write-Host "==> migrate + seed (idempotent)..." -ForegroundColor Cyan
Push-Location $server
& node dist/index.js migrate | Out-Null
if (-not $SkipSeed) { & node dist/index.js seed | Out-Null }
Pop-Location

# ---- 6. start API & UI, record PIDs in .runtime/ -----------------------------
if (-not $apiPid) {
  $apiOut = Join-Path $runtime "api.log"
  $apiErr = Join-Path $runtime "api.err.log"
  $env:API_PORT = "$ApiPort"
  $apiProc = Start-Process -FilePath "node" -ArgumentList "dist/index.js" -WorkingDirectory $server -WindowStyle Hidden `
    -RedirectStandardOutput $apiOut -RedirectStandardError $apiErr -PassThru
  Set-Content -LiteralPath (Join-Path $runtime "api.pid") -Value $apiProc.Id -Encoding ASCII
  Set-Content -LiteralPath (Join-Path $runtime "api.port") -Value $ApiPort -Encoding ASCII
  Write-Host ("  API started  PID " + $apiProc.Id + " -> http://127.0.0.1:" + $ApiPort)
  $apiPid = $apiProc.Id
}
if (-not $uiPid) {
  $vite = Join-Path $ui "node_modules\vite\bin\vite.js"
  $uiOut = Join-Path $runtime "ui.log"
  $uiErr = Join-Path $runtime "ui.err.log"
  $uiProc = Start-Process -FilePath "node" -ArgumentList @($vite, "preview", "--host", "127.0.0.1", "--port", "$UiPort", "--strictPort") `
    -WorkingDirectory $ui -WindowStyle Hidden -RedirectStandardOutput $uiOut -RedirectStandardError $uiErr -PassThru
  Set-Content -LiteralPath (Join-Path $runtime "ui.pid") -Value $uiProc.Id -Encoding ASCII
  Set-Content -LiteralPath (Join-Path $runtime "ui.port") -Value $UiPort -Encoding ASCII
  Write-Host ("  UI started   PID " + $uiProc.Id + " -> http://127.0.0.1:" + $UiPort)
  $uiPid = $uiProc.Id
}

# ---- 7. health check --------------------------------------------------------
$h = $null
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Milliseconds 300
  $h = ApiHealth $ApiPort
  if ($h -and $h.ok) { break }
}
if (-not ($h -and $h.ok)) {
  Fail "API did not become healthy on port $ApiPort. See .runtime/api.err.log and .runtime/api.log"
}
Write-Host ""
Write-Host ("Health: ok · version " + $h.version + " · http://127.0.0.1:" + $ApiPort + "/api/health") -ForegroundColor Green
Write-Host ("Open UI: http://127.0.0.1:" + $UiPort + "/") -ForegroundColor Green
Write-Host "Default demo login (local only): admin@northwind.local / admin12345"
Write-Host "Stop: .\scripts\stop.ps1"
