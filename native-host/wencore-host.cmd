@echo off
rem WenCore native host: use the installed app's embedded Electron Node first,
rem then a development Electron, then PATH node. No dev-environment requirement.
set "WEN_EXE=%LOCALAPPDATA%\Programs\WenCore\WenCore.exe"
if exist "%WEN_EXE%" goto electron
set "WEN_EXE=%~dp0..\desktop\node_modules\electron\dist\electron.exe"
if exist "%WEN_EXE%" goto electron
where node >nul 2>nul
if %errorlevel%==0 (
  node "%~dp0host.mjs" %*
  goto end
)
echo WenCore host: no embedded Electron or Node runtime found 1>&2
exit /b 1
:electron
set "ELECTRON_RUN_AS_NODE=1"
"%WEN_EXE%" "%~dp0host.mjs" %*
:end
