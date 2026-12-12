@echo off
setlocal DisableDelayedExpansion
set "ELECTRON_RUN_AS_NODE=1"
"%~dp0..\devkit.exe" "%~dp0..\resources\app.asar\server\desktop-plugin-cli.mjs" %*
exit /b %errorlevel%
