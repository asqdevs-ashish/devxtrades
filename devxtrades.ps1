<#
  DEVXTRADES helper for Windows PowerShell.

  Usage (from the project folder):
    .\devxtrades.ps1            # install if needed, build if needed, start production server, open browser
    .\devxtrades.ps1 -Dev       # development mode (hot reload)
    .\devxtrades.ps1 -Backup    # one-off database backup into data\backups

  If PowerShell blocks scripts, run once:  Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
#>
param(
  [switch]$Dev,
  [switch]$Backup,
  [int]$Port = 3000
)

$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Node.js is not installed. Install Node.js 22 LTS or newer from https://nodejs.org" -ForegroundColor Red
  exit 1
}

$nodeMajor = [int]((node -p "process.versions.node.split('.')[0]").Trim())
if ($nodeMajor -lt 22) {
  Write-Host "Node.js $nodeMajor found; DEVXTRADES needs Node.js 22.13 or newer (built-in SQLite)." -ForegroundColor Red
  exit 1
}

if (-not (Test-Path "node_modules")) {
  Write-Host "Installing dependencies (first run)..." -ForegroundColor Cyan
  npm install
}

if ($Backup) {
  npm run db:backup
  exit $LASTEXITCODE
}

if ($Dev) {
  Start-Process "http://localhost:$Port"
  npm run dev
  exit $LASTEXITCODE
}

if (-not (Test-Path ".next\BUILD_ID")) {
  Write-Host "Building production bundle (first run)..." -ForegroundColor Cyan
  npm run build
}

Write-Host "Starting DEVXTRADES on http://localhost:$Port  (Ctrl+C to stop; alerts pause when this window closes)" -ForegroundColor Green
Start-Process "http://localhost:$Port"
npm start
