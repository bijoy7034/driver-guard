@echo off
setlocal EnableExtensions

for %%I in ("%~dp0..") do set "PROJECT_ROOT=%%~fI"
cd /d "%PROJECT_ROOT%" || exit /b 1

if /I "%~1"=="--help" goto usage
if /I "%~1"=="-h" goto usage
set "SETUP_ONLY=0"
if /I "%~1"=="--setup-only" set "SETUP_ONLY=1"
if not "%~1"=="" if /I not "%~1"=="--setup-only" (
  echo Unknown option: %~1 1>&2
  goto usage_error
)
if not "%~2"=="" goto usage_error

py -3.11 --version >nul 2>&1
if errorlevel 1 (
  echo Python 3.11 with the Windows Python Launcher is required. 1>&2
  exit /b 1
)
node -e "process.exit(Number(process.versions.node.split('.')[0]) < 20 ? 1 : 0)"
if errorlevel 1 (
  echo Node.js 20 or newer is required. 1>&2
  exit /b 1
)
where npm >nul 2>&1
if errorlevel 1 (
  echo npm is required; install it with Node.js 20 or newer. 1>&2
  exit /b 1
)

if not exist ".venv311\Scripts\python.exe" (
  py -3.11 -m venv .venv311
  if errorlevel 1 exit /b 1
)
".venv311\Scripts\python.exe" -c "import sys; raise SystemExit(sys.version_info < (3, 11))"
if errorlevel 1 (
  echo The existing .venv311 uses Python older than 3.11. Recreate it before continuing. 1>&2
  exit /b 1
)

".venv311\Scripts\python.exe" scripts\prepare_local_env.py
if errorlevel 1 exit /b 1
".venv311\Scripts\python.exe" -m pip install -r backend\requirements.txt
if errorlevel 1 exit /b 1
npm install --prefix frontend
if errorlevel 1 exit /b 1
".venv311\Scripts\python.exe" scripts\download_vision_model.py
if errorlevel 1 exit /b 1

if "%SETUP_ONLY%"=="1" (
  echo Setup complete. Start the app with: scripts\run_local.bat
  exit /b 0
)

echo Ensure MongoDB is running, or set DATABASE_URL in .env to your MongoDB instance.
echo Starting API and frontend in separate windows. Press Ctrl+C in each to stop them.
start "DriveGuard API" /D "%PROJECT_ROOT%" cmd /k ""%PROJECT_ROOT%\.venv311\Scripts\python.exe" -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8001"
timeout /t 2 /nobreak >nul
start "DriveGuard Frontend" /D "%PROJECT_ROOT%\frontend" cmd /k "set VITE_API_BASE_URL=http://127.0.0.1:8001&& npm run dev -- --host 127.0.0.1 --port 5173 --strictPort"
echo.
echo Frontend: http://localhost:5173
echo API:      http://localhost:8001
echo Health:   http://localhost:8001/api/v1/health
exit /b 0

:usage
echo Usage: scripts\run_local.bat [--setup-only]
echo   --setup-only  Install dependencies and local models without starting servers.
exit /b 0

:usage_error
echo Usage: scripts\run_local.bat [--setup-only] 1>&2
exit /b 2
