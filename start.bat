@echo off
setlocal EnableDelayedExpansion

cd /d "%~dp0"

echo.
echo ============================================
echo   PopDrop - YouTube downloader GUI
echo ============================================
echo.

REM --- 1. Node.js check ---------------------------------------------------
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not on PATH.
  echo         Install it from https://nodejs.org/ (LTS recommended^), then re-run this script.
  echo.
  pause
  exit /b 1
)

for /f "tokens=*" %%v in ('node -v') do set NODE_VER=%%v
echo [OK] Node.js !NODE_VER! detected.

REM --- 2. npm dependencies ------------------------------------------------
if not exist "node_modules\" (
  echo.
  echo [STEP] Installing npm packages... ^(first run, may take a minute^)
  call npm install
  if errorlevel 1 (
    echo.
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
) else (
  echo [OK] node_modules already present.
)

REM --- 3. yt-dlp / ffmpeg / deno (PATH first, then local) -----------------
set NEED_TOOLS=0

where yt-dlp >nul 2>nul
if errorlevel 1 (
  if not exist "tools\yt-dlp\yt-dlp.exe" (
    set NEED_TOOLS=1
    echo [INFO] yt-dlp not found on PATH or in tools\yt-dlp.
  ) else (
    echo [OK] yt-dlp found locally.
  )
) else (
  echo [OK] yt-dlp found on system PATH.
)

where ffmpeg >nul 2>nul
if errorlevel 1 (
  set FFMPEG_LOCAL=0
  if exist "tools\ffmpeg\" (
    dir /s /b "tools\ffmpeg\ffmpeg.exe" >nul 2>nul
    if not errorlevel 1 set FFMPEG_LOCAL=1
  )
  if "!FFMPEG_LOCAL!"=="0" (
    set NEED_TOOLS=1
    echo [INFO] FFmpeg not found on PATH or in tools\ffmpeg.
  ) else (
    echo [OK] FFmpeg found locally.
  )
) else (
  echo [OK] FFmpeg found on system PATH.
)

if "!NEED_TOOLS!"=="1" (
  echo.
  echo [STEP] Downloading missing tools into tools\ ^(skips anything already present^)...
  call npm run install:tools
  if errorlevel 1 (
    echo.
    echo [ERROR] Tool download failed.
    pause
    exit /b 1
  )
)

REM --- 4. Frontend build --------------------------------------------------
if not exist "dist\index.html" (
  echo.
  echo [STEP] Building frontend...
  call npm run build
  if errorlevel 1 (
    echo.
    echo [ERROR] Frontend build failed.
    pause
    exit /b 1
  )
) else (
  echo [OK] Frontend build present.
)

REM --- 5. Launch ----------------------------------------------------------
echo.
echo ============================================
echo   Starting server on http://localhost:3030
echo   Press Ctrl+C in this window to stop.
echo ============================================
echo.

start "" "http://localhost:3030"
call npm start

endlocal
