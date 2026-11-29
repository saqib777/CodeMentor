@echo off
setlocal
set CSC_IDENTITY_AUTO_DISCOVERY=false
cd /d "%~dp0"

echo ============================================================
echo  CodeMentor - build Windows installer
echo ============================================================

echo.
echo [1/4] Building the backend (PyInstaller)...
cd backend
if not exist venv\Scripts\python.exe (
  echo ERROR: backend\venv not found. Create it first: python -m venv venv ^&^& venv\Scripts\activate ^&^& pip install -r requirements.txt
  exit /b 1
)
call venv\Scripts\activate
pip install -q -r requirements.txt pyinstaller
if errorlevel 1 exit /b 1
python build_backend.py
if errorlevel 1 exit /b 1

REM Optional: set INCLUDE_KEY=1 before running to bake YOUR Groq key into the installer.
REM Only do that for an installer that stays on your own machine - anyone who gets it can read the key.
if "%INCLUDE_KEY%"=="1" (
  if exist .env (
    copy /y .env dist\codementor-backend\bundled.env >nul
    echo Included your key in the installer ^(INCLUDE_KEY=1^).
  )
)
call deactivate
cd ..

echo.
echo [2/4] Installing frontend dependencies...
cd frontend
call npm install
if errorlevel 1 exit /b 1
call npm install --save-dev electron-builder
if errorlevel 1 exit /b 1

echo.
echo [3/4] Configuring packaging...
node setup-packaging.cjs
if errorlevel 1 exit /b 1

echo.
echo [4/4] Building the installer...
call npm run pack:win
if errorlevel 1 exit /b 1

echo.
echo ============================================================
echo  Done. Installer is in frontend\release\
echo ============================================================
dir /b release\*.exe
endlocal
