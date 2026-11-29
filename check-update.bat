@echo off
REM Run in the project root (the folder that contains backend and frontend).
cd /d "%~dp0"
echo.
echo ===== CodeMentor project check =====
echo.
for %%F in (frontend\package.json frontend\tsconfig.json frontend\vite.config.ts frontend\index.html frontend\src\main.tsx frontend\src\App.tsx frontend\src\App.css frontend\src\theme-extras.css frontend\electron\main.cjs frontend\electron\preload.cjs backend\main.py backend\exercises.py backend\tutor_engine.py backend\requirements.txt) do (
  if exist "%%F" (echo [OK]      %%F) else (echo [MISSING] %%F)
)
if exist backend\.env (echo [OK]      backend\.env) else (if exist "%USERPROFILE%\.codementor.env" (echo [OK]      key file in your user folder) else (echo [MISSING] Groq key file - the AI tutor will not answer until you add one))
echo.
findstr /c:"2026-11-05.1" frontend\src\App.tsx >nul 2>&1 && (echo [OK]  App.tsx is the latest) || (echo [OLD] App.tsx is NOT the latest)
findstr /c:"2026-11-05.1" backend\main.py >nul 2>&1 && (echo [OK]  main.py is the latest) || (echo [OLD] main.py is NOT the latest)
findstr /c:"stream_chat" backend\tutor_engine.py >nul 2>&1 && (echo [OK]  tutor_engine.py is the latest) || (echo [OLD] tutor_engine.py is NOT the latest)
findstr /c:"file-open" frontend\electron\main.cjs >nul 2>&1 && (echo [OK]  main.cjs is the latest) || (echo [OLD] main.cjs is NOT the latest)
echo.
if exist backend\venv\Scripts\python.exe (
  backend\venv\Scripts\python.exe -c "import websockets; print('[OK]  websockets is installed')" 2>nul || echo [MISSING] websockets - run setup-first-time.bat
) else (
  echo [MISSING] backend\venv - run setup-first-time.bat
)
echo.
if /i not "%1"=="nopause" pause
