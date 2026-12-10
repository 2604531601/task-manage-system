@echo off
setlocal
cd /d "%~dp0"
if exist .venv\Scripts\python.exe goto ready
where py >nul 2>nul
if errorlevel 1 (python -m venv .venv) else (py -3 -m venv .venv)
if errorlevel 1 goto failed
:ready
.venv\Scripts\python.exe -c "import flask, openpyxl" >nul 2>nul
if not errorlevel 1 goto run
.venv\Scripts\python.exe -m pip install -r requirements.txt
if errorlevel 1 goto failed
:run
echo Open http://127.0.0.1:5000 in your browser.
.venv\Scripts\python.exe app.py
pause
exit /b
:failed
echo Setup failed. Install Python 3.10+ and check your network connection.
pause
exit /b 1
