<#
.SYNOPSIS
  EduConnect Windows Server Deploy & Update Helper (for 192.168.1.120)
.DESCRIPTION
  Prepares .env if missing, installs backend dependencies if needed,
  runs Knex migrations, builds the verified OTA bundle zip from backend\public,
  and starts the EduConnect backend on port 5000 (with PM2 if installed).
#>

$ErrorActionPreference = 'Stop'
$BackendDir = Split-Path -Parent $PSScriptRoot
Set-Location $BackendDir

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  EduConnect Windows Server Setup & OTA Publisher" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js is not installed. Please install Node.js LTS first."
  exit 1
}

$EnvFile = Join-Path $BackendDir '.env'
if (-not (Test-Path $EnvFile)) {
  Write-Host "[1/4] Creating default .env file..." -ForegroundColor Yellow
  $jwtSecret = [System.Guid]::NewGuid().ToString('N') + [System.Guid]::NewGuid().ToString('N')
  $refreshSecret = [System.Guid]::NewGuid().ToString('N') + [System.Guid]::NewGuid().ToString('N')
  $encBytes = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($encBytes)
  $encKey = -join ($encBytes | ForEach-Object { $_.ToString('x2') })

  @"
NODE_ENV=production
PORT=5000
HOST=0.0.0.0
FRONTEND_URL=http://192.168.1.120:5000
DB_CLIENT=sqlite3
JWT_SECRET=$jwtSecret
REFRESH_SECRET=$refreshSecret
ENCRYPTION_KEY=$encKey
# Optional WebRTC TURN (for intranet/NAT calls):
# TURN_URL=turn:your-turn-server:3478
# TURN_USERNAME=educonnect
# TURN_CREDENTIAL=change-me
# Optional SMS Gateway (Kavenegar):
# SMS_PROVIDER=kavenegar
# SMS_API_KEY=your-kavenegar-key
# SMS_SENDER_LINE=3000770099
# Optional Tunnel URL (auto-set when using start_tunnel_cloudflare.bat):
# TUNNEL_URL=https://your-subdomain.trycloudflare.com
"@ | Set-Content -Path $EnvFile -Encoding UTF8
  Write-Host "Created $EnvFile with fresh random secrets." -ForegroundColor Green
} else {
  Write-Host "[1/4] Existing .env found (kept untouched)." -ForegroundColor Green
}

if (-not (Test-Path (Join-Path $BackendDir 'node_modules'))) {
  Write-Host "[2/4] Installing backend dependencies..." -ForegroundColor Yellow
  npm install --omit=dev
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} else {
  Write-Host "[2/4] node_modules already present." -ForegroundColor Green
}

Write-Host "[3/4] Running database migrations..." -ForegroundColor Yellow
npm run migrate
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "[4/4] Building verified OTA bundle zip from backend\public..." -ForegroundColor Yellow
node -e "const { ensureOtaBundle } = require('./src/utils/otaBundle'); ensureOtaBundle({ force: true }).then((r) => { console.log(r ? 'OTA_READY build=' + r.manifest.build + ' size=' + r.manifest.size + ' sha256=' + r.manifest.sha256 : 'NO_PUBLIC_INDEX'); });"

Write-Host ""
Write-Host "Server ready! Start options:" -ForegroundColor Cyan
Write-Host "  - Direct:  npm start"
Write-Host "  - PM2:     pm2 start src/app.js --name educonnect-api"
Write-Host "  - Tunnel:  .\scripts\start_tunnel_cloudflare.bat"
Write-Host ""

if (Get-Command pm2 -ErrorAction SilentlyContinue) {
  $exists = pm2 describe educonnect-api 2>$null
  if ($LASTEXITCODE -eq 0) {
    Write-Host "Restarting PM2 service 'educonnect-api'..." -ForegroundColor Yellow
    pm2 restart educonnect-api --update-env
  } else {
    Write-Host "Starting PM2 service 'educonnect-api'..." -ForegroundColor Yellow
    pm2 start src/app.js --name educonnect-api
    pm2 save
  }
} else {
  Write-Host "Tip: Install PM2 globally ('npm i -g pm2') for auto-restart on boot." -ForegroundColor DarkGray
  Write-Host "Running server now in foreground..." -ForegroundColor Yellow
  npm start
}
