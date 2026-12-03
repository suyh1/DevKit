Unicode true
!include LogicLib.nsh
!include FileFunc.nsh
Name "DevKit"
OutFile "${PACKAGE_FILE}"
Icon "${ICON}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\DevKit Native"
SetCompressor zlib
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\DevKitNative"
Var options
Var noIntegration

Section
  ${GetParameters} $options
  ClearErrors
  ${GetOptions} $options "/NOINTEGRATION" $noIntegration
  ${If} ${Errors}
    StrCpy $noIntegration "0"
  ${Else}
    StrCpy $noIntegration "1"
  ${EndIf}
  ; Never overlay an old browser runtime or recursively delete a user's files.
  IfFileExists "$INSTDIR\resources\app.asar" 0 +3
    SetErrorLevel 2
    Abort
  SetOutPath "$INSTDIR"
  File /oname=devkit.exe "${BINARY}"
  File "${PAYLOAD}\LICENSE"
  File "${PAYLOAD}\README.md"
  File "${PAYLOAD}\THIRD-PARTY.txt"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  ${If} $noIntegration == "0"
    CreateShortcut "$SMPROGRAMS\DevKit Native.lnk" "$INSTDIR\devkit.exe"
    WriteRegStr HKCU "${ARP}" "DisplayName" "DevKit (Native)"
    WriteRegStr HKCU "${ARP}" "DisplayVersion" "${VERSION}"
    WriteRegStr HKCU "${ARP}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  ${EndIf}
SectionEnd

Section "Uninstall"
  ReadRegStr $0 HKCU "${ARP}" "UninstallString"
  ${If} $0 == '"$INSTDIR\uninstall.exe"'
    Delete "$SMPROGRAMS\DevKit Native.lnk"
    DeleteRegKey HKCU "${ARP}"
  ${EndIf}
  Delete "$INSTDIR\devkit.exe"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\THIRD-PARTY.txt"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd