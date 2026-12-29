@echo off
cd /d "%~dp0"
if not exist node_modules\.bin\vite.cmd (
  call npm.cmd ci
  if errorlevel 1 goto failed
)
call npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort --open
if errorlevel 1 goto failed
exit /b
:failed
echo If the portal is already running, open http://127.0.0.1:5173/
pause
