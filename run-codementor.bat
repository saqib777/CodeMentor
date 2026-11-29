@echo off
REM One-click clean start for development. Put this in the project root (next to backend and frontend).
setlocal
cd /d "%~dp0"
echo.
echo ===== CodeMentor: clean start =====
echo.
echo [1/4] Stopping any old CodeMentor backend still holding port 8000...
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /R /C:":8000 .*LISTENING"') do (
  echo       stopping process %%p
  taskkill /F /T /PID %%p >nul 2>&1
)
echo.
echo [2/4] Checking that the update files are in place...
call check-update.bat nopause
echo.
echo [3/4] Making sure the backend dependencies are installed...
if exist backend\venv\Scripts\python.exe (
  backend\venv\Scripts\python.exe -m pip install -q -r backend\requirements.txt
) else (
  echo       backend\venv not found - create it first.
  pause
  exit /b 1
)
echo.
echo [4/4] Building the screen, then starting the app (it starts the backend by itself)...
cd frontend
call npm run build
if errorlevel 1 (
  echo.
  echo BUILD FAILED - the error is above. Copy that text and send it to me.
  pause
  exit /b 1
)
call npx electron .
