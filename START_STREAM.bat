@echo off
setlocal
cd /d "%~dp0"
title Media Bridge - Local Media Hub
if not exist "%~dp0config.json" if exist "%~dp0config.example.json" copy /y "%~dp0config.example.json" "%~dp0config.json" >nul
if not exist "%~dp0ffmpeg\ffmpeg.exe" if exist "%~dp0ffmpeg\ffmpeg.zip" (
  echo Extracting bundled FFmpeg tools...
  powershell -NoProfile -Command "Get-ChildItem '%~dp0ffmpeg\*.zip' | ForEach-Object { Expand-Archive -Path $_.FullName -DestinationPath '%~dp0ffmpeg' -Force }"
)
where node >nul 2>&1
if errorlevel 1 goto missing_node
node -e "if(Number(process.versions.node.split('.')[0])<22){console.error('Media Bridge requires Node.js 22 or newer.');process.exit(1)}"
if errorlevel 1 goto missing_node
echo.
node -e "try { const fs = require('node:fs'); const { validateConfig, getLanAddresses } = require('./server.js'); const configPath = process.env.STREAM_CONFIG_PATH || './config.json'; const config = validateConfig(JSON.parse(fs.readFileSync(configPath, 'utf8'))); const port = Number(process.env.PORT || config.port || 8010); const lan = getLanAddresses(); console.log('========================================'); console.log('Media Bridge - Local Media Hub'); if (config.lanAccess) { console.log('LAN access: ON'); if (lan.length) { console.log('LAN connection: CONNECTED'); console.log('Phone / LAN PIN: ' + config.lanPin); console.log('LAN link(s):'); lan.forEach(item => console.log('  - http://' + item.address + ':' + port + ' (' + item.name + ')')); console.log('Local link: http://localhost:' + port); } else { console.log('LAN connection: NOT CONNECTED (no Wi-Fi / Ethernet LAN IP found)'); console.log('Phone / LAN PIN: ' + config.lanPin); console.log('Local link: http://localhost:' + port + ' (this computer only)'); console.log('Connect to Wi-Fi or Ethernet for phone / LAN access.'); } } else { console.log('LAN access: OFF - this computer only'); console.log('LAN connection: ' + (lan.length ? 'CONNECTED (' + lan[0].address + ' - disabled in config)' : 'NOT CONNECTED')); console.log('Local link: http://localhost:' + port); } console.log('========================================'); } catch (error) { console.error('[CONFIG ERROR] ' + error.message); process.exit(1); }"
if errorlevel 1 goto config_error
echo.
node "%~dp0server.js" %*
echo.
echo Stream server stopped. See any error above.
pause
exit /b
:missing_node
echo Install Node.js 22 or newer from https://nodejs.org/
pause
exit /b 1
:config_error
echo Fix config.json, then run this BAT again.
pause
exit /b 1
