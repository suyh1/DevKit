; configs and official-plugins contain user data. Keep it in place on upgrade/uninstall.
; This replaces electron-builder's recursive removal of the entire install folder.
!macro devkitCommandPath action
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File /oname=devkit-command-path.ps1 "${BUILD_RESOURCES_DIR}\cli\windows-command-path.ps1"
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\devkit-command-path.ps1" ${action} "$installMode" "$INSTDIR\bin"'
  Pop $0
  DetailPrint "DevKit terminal command (${action}): $0"
  SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=3000
  SetOutPath "$INSTDIR"
!macroend

!macro customInstall
  !insertmacro devkitCommandPath Install
!macroend

!macro customUnInstall
  !insertmacro devkitCommandPath Remove
!macroend

!macro customRemoveFiles
  SetOutPath "$TEMP"
  FindFirst $R0 $R1 "$INSTDIR\*"
  devkit_remove_next:
    StrCmp $R1 "" devkit_remove_done
    StrCmp $R1 "." devkit_remove_continue
    StrCmp $R1 ".." devkit_remove_continue
    StrCmp $R1 "configs" devkit_remove_continue
    StrCmp $R1 "official-plugins" devkit_remove_continue
    RMDir /r "$INSTDIR\$R1"
    Delete "$INSTDIR\$R1"
  devkit_remove_continue:
    FindNext $R0 $R1
    Goto devkit_remove_next
  devkit_remove_done:
    FindClose $R0
    ; Non-recursive: succeeds only when there is no retained data.
    RMDir "$INSTDIR"
!macroend
