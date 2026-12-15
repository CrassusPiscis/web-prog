@echo off
cd /d "%~dp0.."
if not exist "tmp\lab7\venv\Scripts\python.exe" (
  python -m venv tmp\lab7\venv || goto failed
)
set "PY=tmp\lab7\venv\Scripts\python.exe"
"%PY%" -c "import telethon" 2>nul || "%PY%" -m pip install "telethon>=1.36,<2" || goto failed
"%PY%" scripts\telegram-export.py %* || goto failed
pause
exit /b 0
:failed
echo Export failed.
pause
exit /b 1

