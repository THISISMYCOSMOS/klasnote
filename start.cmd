@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "KN=%LOCALAPPDATA%\klasnote-node"
where node.exe >nul 2>&1 && goto :run
if exist "%KN%\node.exe" set "PATH=%KN%;%PATH%" && goto :run
echo Node.js가 없어요. 먼저 install을 실행하면 자동으로 설치할 수 있어요. 또는 https://nodejs.org/
pause
exit /b 1
:run
node scripts\start.mjs
if errorlevel 1 pause
