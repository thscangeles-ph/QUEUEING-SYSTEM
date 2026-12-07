@echo off
rem THSC Queue Board - local queue server.
rem It runs in the background with no window, so no one can close it by mistake. Double-click this file to start it
rem (or to see that it is already running). To stop it: local-server\stop-queue-server.cmd.
rem What the server prints goes to server.log beside the queue data (server-old.log keeps the previous one).
rem For troubleshooting it can run in a window instead: open a Command Prompt here and type start-local-server.cmd show
cd /d "%~dp0.."
title THSC Queue Server
if exist "local-server\settings.cmd" goto have_settings
echo The local server is not set up yet. Double-click local-server\install-local-server.cmd first.
pause
exit /b 1
:have_settings
call "local-server\settings.cmd"
if exist ".next\BUILD_ID" goto built
echo The app is not built yet. Double-click local-server\install-local-server.cmd first.
pause
exit /b 1
:built
rem The queue, settings, visit history, TV pictures and Telegram data are kept in a database (queue.db, Node.js's built-in
rem SQLite) beside QUEUE_DATA_FILE, with a daily copy in its backups folder. QUEUE_STORE=file in settings.cmd keeps JSON files instead.
if not defined QUEUE_STORE set "QUEUE_STORE=sqlite"
set "NODE_ENV=production"
if not defined QUEUE_DATA_FILE set "QUEUE_DATA_FILE=%LOCALAPPDATA%\THSC-Queue\queue.json"
for %%f in ("%QUEUE_DATA_FILE%") do set "QUEUE_FOLDER=%%~dpf"
if not exist "%QUEUE_FOLDER%" mkdir "%QUEUE_FOLDER%" 2>nul
set "SERVER_LOG=%QUEUE_FOLDER%server.log"
if not exist "%QUEUE_FOLDER%" set "SERVER_LOG=%TEMP%\thsc-queue-server.log"
if /i "%~1"=="hidden" goto hidden

rem Only one server can use the port: if it is already running (e.g. started with Windows), say so and stop here.
netstat -ano | findstr /r /c:":%PORT% .*LISTENING" >nul
if errorlevel 1 goto not_running
echo.
echo  The THSC queue server is already running on this computer.
echo  It runs in the background with no window, so no one can close it by mistake.
call :addresses
echo  To stop it (e.g. before moving the server): local-server\stop-queue-server.cmd
echo.
timeout /t 15
exit /b
:not_running
if /i "%~1"=="show" goto show
rem Start a copy of this file with no window (the "hidden" part below), then close this window.
set "THSC_SERVER_CMD=%~f0"
powershell -NoProfile -Command "Start-Process -FilePath $env:THSC_SERVER_CMD -ArgumentList 'hidden' -WindowStyle Hidden"
echo.
echo  THSC Queue Board - the queue server is starting.
echo  It runs in the background with no window, so no one can close it by mistake.
call :addresses
echo  This window closes by itself.
timeout /t 10
exit /b

:addresses
echo.
echo  On this computer:  http://localhost:%PORT%
echo  Other computers:
powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notmatch 'vEthernet|VirtualBox|VMware|Loopback|Bluetooth' } | ForEach-Object { $t = if ($_.InterfaceAlias -match 'Wi-?Fi|Wireless|WLAN') { 'Wi-Fi:     ' } elseif ($_.InterfaceAlias -match 'Ethernet') { 'LAN cable: ' } else { $_.InterfaceAlias + ': ' }; '                    ' + $t + 'http://' + $_.IPAddress + ':%PORT%' }"
if "%QUEUE_STORE%"=="sqlite" echo  Database:          %QUEUE_FOLDER%queue.db
if not "%QUEUE_STORE%"=="sqlite" echo  Queue data:        %QUEUE_DATA_FILE%
echo  Server log:        %SERVER_LOG%
echo.
exit /b

:hidden
rem The copy with no window. Stop if a server already uses the port (e.g. started twice at the same time).
netstat -ano | findstr /r /c:":%PORT% .*LISTENING" >nul
if not errorlevel 1 exit /b
rem Keep the log small: past about 5 MB it becomes server-old.log and a new one starts.
if exist "%SERVER_LOG%" for %%l in ("%SERVER_LOG%") do if %%~zl GTR 5000000 move /y "%SERVER_LOG%" "%SERVER_LOG:server.log=server-old.log%" >nul 2>nul
rem Open the front desk and the TV display (extended screen) once the server answers, if chosen in setup (also with no window).
set "THSC_DESK_TV=%CD%\tv-setup\start-desk-and-tv.cmd"
if "%OPEN_DESK_AND_TV%"=="1" if exist "%THSC_DESK_TV%" powershell -NoProfile -Command "Start-Process -FilePath $env:THSC_DESK_TV -WindowStyle Hidden"
:run_hidden
>> "%SERVER_LOG%" echo [%date% %time%] Starting the queue server
node node_modules\next\dist\bin\next start -H 0.0.0.0 -p %PORT% >> "%SERVER_LOG%" 2>&1
>> "%SERVER_LOG%" echo [%date% %time%] The queue server stopped. Starting it again in 5 seconds.
ping -n 6 127.0.0.1 >nul
rem Another server took the port meanwhile: leave it running and stop this copy.
netstat -ano | findstr /r /c:":%PORT% .*LISTENING" >nul
if not errorlevel 1 exit /b
goto run_hidden

:show
rem Troubleshooting: the server in this window, printing here. Closing this window stops it.
title THSC Queue Server - keep this window open
call :addresses
if "%OPEN_DESK_AND_TV%"=="1" if exist "tv-setup\start-desk-and-tv.cmd" start "THSC Desk and TV" /min cmd /c "tv-setup\start-desk-and-tv.cmd"
:run
node node_modules\next\dist\bin\next start -H 0.0.0.0 -p %PORT%
echo.
echo The queue server stopped. Starting it again in 5 seconds (close this window to stop it)...
timeout /t 5 /nobreak >nul
goto run
