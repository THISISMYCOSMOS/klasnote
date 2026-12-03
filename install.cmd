@echo off
chcp 65001 >nul
cd /d "%~dp0"
rem 평소 쓰는 Chrome용 설치: AI 연결 프로그램을 등록하고 확장 폴더를 준비한다. 별도 Chrome 창은 띄우지 않는다.
rem Node.js가 없으면 물어본 뒤 scripts\get-node.ps1이 klasnote 전용 Node.js를 %LOCALAPPDATA%\klasnote-node 에 받는다.
set "KN=%LOCALAPPDATA%\klasnote-node"
where node.exe >nul 2>&1 && goto :have_node
if exist "%KN%\node.exe" goto :use_kn
echo.
echo Node.js가 이 PC에 없어요. klasnote 연결 프로그램을 돌리는 데 필요해요.
echo 공식 사이트 nodejs.org에서 받아 klasnote 전용으로 설치할 수 있어요.
echo   - 약 40MB, 관리자 권한 필요 없음, 다른 프로그램과 설정은 바꾸지 않아요.
echo.
choice /c YN /m "지금 자동으로 설치할까요"
if errorlevel 2 goto :no_node
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\get-node.ps1"
if errorlevel 1 goto :node_failed
:use_kn
set "PATH=%KN%;%PATH%"
:have_node
node scripts\setup.mjs --install-only
if errorlevel 1 goto :setup_failed
set "EXT=%LOCALAPPDATA%\KlasSummarizer\extension"
<nul set /p="%EXT%"| clip
echo.
echo ============================================================
echo  설치 완료. 확장 폴더 경로를 클립보드에 복사했습니다.
echo    %EXT%
echo.
echo  평소 Chrome에서 한 번만:
echo   1. 주소창에 chrome://extensions 입력
echo   2. 오른쪽 위 [개발자 모드] 켜기
echo   3. [압축해제된 확장 프로그램을 로드합니다] 클릭
echo   4. 폴더 선택 창 위쪽 주소칸에 Ctrl+V 로 붙여넣고 Enter, [폴더 선택]
echo ============================================================
explorer "%EXT%"
pause
exit /b 0

:no_node
echo.
echo https://nodejs.org/ 에서 LTS를 설치한 뒤 install을 다시 실행하세요.
pause
exit /b 1

:node_failed
echo.
echo https://nodejs.org/ 에서 LTS를 직접 설치한 뒤 install을 다시 실행하세요.
pause
exit /b 1

:setup_failed
echo 설치하지 못했습니다. 위 오류를 확인하세요.
pause
exit /b 1
