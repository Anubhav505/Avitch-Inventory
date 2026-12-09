@echo off
setlocal
cd /d "%~dp0"

netstat -ano | findstr /R /C:":3000 .*LISTENING" >nul
if not errorlevel 1 goto open_app

start "" /b cmd /c "npm.cmd start"

for /L %%i in (1,1,30) do (
    netstat -ano | findstr /R /C:":3000 .*LISTENING" >nul
    if not errorlevel 1 goto open_app
    timeout /t 1 /nobreak >nul
)

echo App start nahi hui. MySQL aur server window check karo.
exit /b 1

:open_app
start "" "http://localhost:3000/login"
exit /b