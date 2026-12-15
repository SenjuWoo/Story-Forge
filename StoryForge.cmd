@echo off
rem Story Forge launcher and CLI shim in one file (Windows treats StoryForge.cmd and storyforge.cmd
rem as the same name, so one file plays both roles):
rem   no arguments, or serve options: launcher mode - runs "serve %*", opens the browser and keeps
rem                                   the window open on failure (double-click, StoryForge.cmd --port 7710)
rem   storyforge <command> [options]: shim mode - passes every argument to server\storyforge.py, no pause
rem                                   (serve [--port N] [--library PATH] [--no-browser] [--allow-host H],
rem                                    doctor [--online], capabilities, route "<request>", verify [--quick],
rem                                    version; every command takes --json)
rem   -h, --help, /?, --version or --json first: shim mode too, so the CLI answers (/? is --help)
rem Delayed expansion stays off so folders containing "!" keep working.
setlocal
set "SF_SCRIPT=%~dp0server\storyforge.py"
set "SF_MODE=shim"
set "SF_ARG1=%~1"
if not defined SF_ARG1 set "SF_MODE=launcher"
if defined SF_ARG1 if "%SF_ARG1:~0,1%"=="-" set "SF_MODE=launcher"
rem Help, version and --json are CLI questions: answer them, never start serve or pause.
for %%A in (-h --help --version --json) do if /i "%SF_ARG1%"=="%%A" set "SF_MODE=shim"
if "%SF_ARG1%"=="/?" set "SF_MODE=help"
set "SF_PY="

py -3 -c "" >nul 2>&1
if not errorlevel 1 set "SF_PY=py -3"
if defined SF_PY goto run
python -c "" >nul 2>&1
if not errorlevel 1 set "SF_PY=python"
if defined SF_PY goto run

echo Story Forge needs Python 3.10 or newer.
echo Install it from https://www.python.org/downloads/ (tick "Add python.exe to PATH") and try again.
set "SF_EXIT=9009"
if "%SF_MODE%"=="launcher" goto failed
exit /b 9009

:run
if "%SF_MODE%"=="launcher" goto launcher
if "%SF_MODE%"=="help" goto help
%SF_PY% "%SF_SCRIPT%" %*
exit /b %ERRORLEVEL%

:help
%SF_PY% "%SF_SCRIPT%" --help
exit /b %ERRORLEVEL%

:launcher
%SF_PY% "%SF_SCRIPT%" serve %*
set "SF_EXIT=%ERRORLEVEL%"
if "%SF_EXIT%"=="0" exit /b 0

:failed
echo.
echo Story Forge stopped with exit code %SF_EXIT%. The message above says why.
pause
exit /b %SF_EXIT%
