@echo off
title Zerovolt - local demo
cd /d "%~dp0server"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed.
  echo   1^) Go to https://nodejs.org and install the LTS version ^(click Next through the installer^).
  echo   2^) Close this window, then double-click start-app.bat again.
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing dependencies ^(one time, may take a couple of minutes^)...
  call npm install
)

REM Seed demo operator + stations once.
if not exist ".demo-seeded" (
  echo Seeding demo data...
  call npm run seed:demo
  echo seeded> ".demo-seeded"
)

set ALLOW_MOCK_PAYMENTS=true
set ADMIN_PASSWORD=admin123
set ENABLE_TEST_CHARGER=true

echo.
echo ============================================================
echo   Zerovolt is starting on http://localhost:4000
echo.
echo   Operator CMS : http://localhost:4000/cms
echo   Login        : admin@zerovolt.com  /  admin123
echo.
echo   In the CMS: Stations - click "Test charger" to bring a
echo   charger online, then "Kiosk" to open the kiosk link.
echo   (Close this window to stop the app.)
echo ============================================================
echo.

REM Open the CMS a few seconds after the server starts.
start "" cmd /c "timeout /t 6 >nul & start "" http://localhost:4000/cms"

call npm start
pause
