@echo off
setlocal EnableExtensions
set "APP_DIR=%~dp0"
cd /d "%APP_DIR%"
title Media Bridge Setup

echo ========================================
echo   Media Bridge - First-Time Setup
echo ========================================
echo App folder: %APP_DIR%

if not exist "%APP_DIR%server.js" goto missing_files
if not exist "%APP_DIR%public\index.html" goto missing_files
if not exist "%APP_DIR%package.json" goto missing_files

rem --- 1. Check / Install Node.js 22+ ---
call :find_node
if not errorlevel 1 goto node_ready

echo [SETUP] Node.js 22+ not found. Attempting installation...
where winget >nul 2>&1
if errorlevel 1 goto missing_node

winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
if errorlevel 1 goto missing_node

for /f "usebackq delims=" %%P in (`powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"`) do set "PATH=%%P"
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"

call :find_node
if errorlevel 1 goto missing_node

:node_ready
for /f "delims=" %%V in ('node -v') do set "NODE_VER=%%V"
echo [OK] Node.js %NODE_VER%

rem --- 2. Extract / Locate / Install FFmpeg & yt-dlp ---
set "TOOLS_DIR="
if exist "%APP_DIR%ffmpeg\ffmpeg.zip" (
  if not exist "%APP_DIR%ffmpeg\ffmpeg.exe" (
    echo [SETUP] Extracting bundled FFmpeg tools...
    powershell -NoProfile -Command "Get-ChildItem '%APP_DIR%ffmpeg\*.zip' | ForEach-Object { Expand-Archive -Path $_.FullName -DestinationPath '%APP_DIR%ffmpeg' -Force }"
  )
)

if exist "%APP_DIR%ffmpeg\ffmpeg.exe" set "TOOLS_DIR=%APP_DIR%ffmpeg"
if not defined TOOLS_DIR if exist "%APP_DIR%..\ffmpeg\ffmpeg.exe" (
  for %%I in ("%APP_DIR%..\ffmpeg") do set "TOOLS_DIR=%%~fI"
)

if not defined TOOLS_DIR (
  where ffmpeg >nul 2>&1
  if errorlevel 1 (
    echo [SETUP] FFmpeg not found. Checking winget...
    where winget >nul 2>&1
    if not errorlevel 1 (
      winget install --id Gyan.FFmpeg -e --accept-package-agreements --accept-source-agreements
      for /f "usebackq delims=" %%P in (`powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"`) do set "PATH=%%P"
    )
  )
)

if not defined TOOLS_DIR (
  where ffmpeg >nul 2>&1
  if not errorlevel 1 (
    for /f "delims=" %%F in ('where ffmpeg') do (
      if not defined TOOLS_DIR set "TOOLS_DIR=%%~dpF"
    )
  )
)
if defined TOOLS_DIR if "%TOOLS_DIR:~-1%"=="\" set "TOOLS_DIR=%TOOLS_DIR:~0,-1%"

if not defined TOOLS_DIR (
  echo [WARN] FFmpeg was not found. Direct playback works, but transcoding/ABR needs FFmpeg.
  set "TOOLS_DIR=%APP_DIR%ffmpeg"
)

if not exist "%TOOLS_DIR%" mkdir "%TOOLS_DIR%" >nul 2>&1

if not exist "%TOOLS_DIR%\yt-dlp.exe" (
  where yt-dlp >nul 2>&1
  if errorlevel 1 (
    echo [SETUP] Downloading yt-dlp.exe into "%TOOLS_DIR%"...
    powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' -OutFile '%TOOLS_DIR%\yt-dlp.exe' } catch { exit 1 }"
    if errorlevel 1 echo [WARN] Could not download yt-dlp.exe automatically. Direct URLs and local files still work.
  )
)

rem --- 3. Configure config.json & verify file locations ---
node -e "const fs=require('node:fs'),path=require('node:path'),{validateConfig,getLanAddresses}=require('./server.js');const appDir=path.resolve(process.argv[1]),toolsDir=path.resolve(process.argv[2]),cfgPath=path.join(appDir,'config.json'),exPath=path.join(appDir,'config.example.json');const isNew=!fs.existsSync(cfgPath);let raw={};if(!isNew){raw=JSON.parse(fs.readFileSync(cfgPath,'utf8'));}else if(fs.existsSync(exPath)){raw=JSON.parse(fs.readFileSync(exPath,'utf8'));}const curTools=raw.toolsFolder?path.resolve(appDir,raw.toolsFolder):'';if(isNew||!curTools||!fs.existsSync(path.join(curTools,'ffmpeg.exe'))){if(fs.existsSync(path.join(toolsDir,'ffmpeg.exe'))||isNew)raw.toolsFolder=toolsDir;}const cfg=validateConfig(raw);fs.writeFileSync(cfgPath,JSON.stringify(cfg,null,2)+'\n','utf8');const port=Number(process.env.PORT||cfg.port||8010);console.log('[OK] Config file : '+cfgPath);console.log('[OK] Tools folder: '+(cfg.toolsFolder||'PATH'));['ffmpeg.exe','ffprobe.exe','yt-dlp.exe'].forEach(f=>{const p=path.join(cfg.toolsFolder||toolsDir,f);console.log('     - '+f+': '+(fs.existsSync(p)?'ready':'not in tools folder (checking PATH)'));});console.log('----------------------------------------');console.log('Local URL : http://localhost:'+port);if(cfg.lanAccess){const lan=getLanAddresses();console.log('LAN access: ON (PIN: '+cfg.lanPin+')');lan.forEach(i=>console.log('LAN URL   : http://'+i.address+':'+port+' ('+i.name+')'));}else{console.log('LAN access: OFF (this computer only)');}console.log('========================================');" "%APP_DIR%." "%TOOLS_DIR%\."
if errorlevel 1 goto config_error

rem --- 4. Syntax verification ---
node --check "%APP_DIR%server.js"
if errorlevel 1 goto check_error
node --check "%APP_DIR%remote-stream.js"
if errorlevel 1 goto check_error
node --check "%APP_DIR%abr.js"
if errorlevel 1 goto check_error
echo [OK] Server files verified.

if /i "%~1"=="--no-start" (
  echo [DONE] Setup completed cleanly.
  exit /b 0
)

echo.
echo Starting Media Bridge...
node "%APP_DIR%server.js" %*
echo.
echo Media Bridge stopped. See any message above if it exited with an error.
pause
exit /b 0

:find_node
where node >nul 2>&1
if errorlevel 1 (
  if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
)
where node >nul 2>&1
if errorlevel 1 exit /b 1
node -e "process.exit(Number(process.versions.node.split('.')[0])>=22?0:1)" >nul 2>&1
exit /b %errorlevel%

:missing_files
echo [ERROR] Core Media Bridge files (server.js, package.json, public\index.html) were not found in "%APP_DIR%".
pause
exit /b 1

:missing_node
echo [ERROR] Node.js 22 or newer is required.
echo Download and install Node.js 22+ from: https://nodejs.org/
echo After installing, run setup.bat again.
pause
exit /b 1

:config_error
echo [ERROR] Invalid config.json. Fix or delete config.json and run setup.bat again.
pause
exit /b 1

:check_error
echo [ERROR] Server syntax verification failed.
pause
exit /b 1
