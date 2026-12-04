@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not "%~2"=="" goto usage
if not "%~1"=="" if not "%~1"=="--self-check" goto usage
where cargo.exe >nul 2>&1 || (
    echo Building the native desktop from source requires Cargo on PATH. 1>&2
    goto failed
)
cargo.exe run --release --locked --manifest-path rust/native-workbench/Cargo.toml -- %*
if errorlevel 1 goto failed
popd
exit /b 0

:usage
echo Usage: start-preview.cmd [--self-check] 1>&2
:failed
popd
if not defined DEVKIT_PREVIEW_NO_PAUSE pause
exit /b 1