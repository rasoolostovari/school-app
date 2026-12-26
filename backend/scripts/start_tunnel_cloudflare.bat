@echo off
chcp 65001 >nul
echo ==========================================================
echo   EduConnect Persistent HTTPS Tunnel (Cloudflare)
echo ==========================================================
echo.

where cloudflared >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] cloudflared is not installed on this machine.
  echo Download from: https://github.com/cloudflare/cloudflared/releases
  echo Or run scripts\start_permanent_tunnel.bat for SSH Pinggy tunnel.
  pause
  exit /b 1
)

set "TARGET_URL=http://127.0.0.1:5000"

:LOOP
if defined CF_TUNNEL_TOKEN (
  echo [%date% %time%] Starting named Cloudflare tunnel...
  cloudflared tunnel --no-autoupdate run --token "%CF_TUNNEL_TOKEN%"
) else (
  echo [%date% %time%] Starting Cloudflare HTTPS quick tunnel to %TARGET_URL% ...
  cloudflared tunnel --no-autoupdate --url %TARGET_URL%
)

echo [%date% %time%] Tunnel disconnected! Reconnecting in 5 seconds...
timeout /t 5 /nobreak >nul
goto LOOP
