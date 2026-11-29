@echo off
setlocal
cd /d "%~dp0"
echo ===== CodeMentor: first-time setup =====
echo.
where python >nul 2>&1
if errorlevel 1 goto nopython
where node >nul 2>&1
if errorlevel 1 goto nonode

echo [1/4] Creating the backend Python environment...
cd backend
if not exist venv\Scripts\python.exe python -m venv venv
if errorlevel 1 goto fail
echo [2/4] Installing the backend requirements (a few minutes)...
venv\Scripts\python.exe -m pip install --upgrade pip -q
venv\Scripts\python.exe -m pip install -r requirements.txt
if errorlevel 1 goto fail
cd ..

echo.
echo [3/4] Groq API key (for the AI tutor)...
if exist backend\.env goto keyok
set /p GROQKEY=Paste your Groq API key and press Enter (or just press Enter to skip): 
if "%GROQKEY%"=="" goto keyskip
(echo GROQ_API_KEY=%GROQKEY%)> backend\.env 2>nul
if exist backend\.env goto keysaved
(echo GROQ_API_KEY=%GROQKEY%)> "%USERPROFILE%\.codementor.env"
echo Windows would not let me create backend\.env here, so the key was saved to
echo %USERPROFILE%\.codementor.env instead. The app reads it from there too.
goto frontend
:keysaved
echo Saved to backend\.env
goto frontend
:keyok
echo backend\.env already exists - leaving it alone.
goto frontend
:keyskip
echo Skipped. You can add the key later (see START_HERE.txt).

:frontend
echo.
echo [4/4] Installing the screen's dependencies (a few minutes)...
cd frontend
call npm install
if errorlevel 1 goto fail
cd ..
echo.
echo ===== Setup finished. Next: double-click run-codementor.bat =====
pause
exit /b 0

:nopython
echo ERROR: Python was not found. Install Python 3.10 or newer from python.org and tick "Add python.exe to PATH", then run this again.
pause
exit /b 1
:nonode
echo ERROR: Node.js was not found. Install the LTS version from nodejs.org, then run this again.
pause
exit /b 1
:fail
echo.
echo SETUP FAILED - the error is shown above. Copy that text and send it to me.
pause
exit /b 1
