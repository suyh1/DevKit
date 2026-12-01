@echo off
setlocal
title DevKit Source Preview
pushd "%~dp0" || exit /b 1

call node -e "const [maj, min] = process.versions.node.split('.').map(Number); process.exit(maj > 24 || (maj === 24 && min >= 11) ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
    echo Install Node.js 24.11.0 or newer and make sure it is available on PATH.
    goto failed
)
where npm.cmd >nul 2>&1
if errorlevel 1 (
    echo npm was not found on PATH. Check your Node.js installation.
    goto failed
)

call node scripts\prepare-preview-rust.mjs %*
if "%errorlevel%"=="2" (
    popd
    exit /b 0
)
if errorlevel 1 goto failed

call node -e "require.resolve('vite'); require.resolve('typescript'); require.resolve('electron')" >nul 2>&1
if errorlevel 1 (
    echo Installing project dependencies...
    call npm.cmd ci --include=dev
    if errorlevel 1 goto failed
)

echo Building DevKit from the current source...
call npm.cmd run desktop -- --preview
if errorlevel 1 goto failed
popd
exit /b 0

:failed
echo.
echo DevKit preview could not start. See the message above.
popd
if not defined DEVKIT_PREVIEW_NO_PAUSE pause
exit /b 1
