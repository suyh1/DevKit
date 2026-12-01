Unicode True
Name "DevKit Rust Preview"
OutFile "${PACKAGE_FILE}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\DevKit Rust Preview"
DirectoryText "Choose the installation directory for DevKit Rust Preview."
Page directory
Page instfiles
UninstPage instfiles
Section
  SetOutPath "$INSTDIR"
  File /oname=devkit-desktop.exe "${BINARY}"
  File "${PAYLOAD}\LICENSE"
  File "${PAYLOAD}\THIRD-PARTY.txt"
  File "${PAYLOAD}\README.md"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateShortcut "$SMPROGRAMS\DevKit Rust Preview.lnk" "$INSTDIR\devkit-desktop.exe"
SectionEnd
Section "Uninstall"
  Delete "$SMPROGRAMS\DevKit Rust Preview.lnk"
  Delete "$INSTDIR\devkit-desktop.exe"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\THIRD-PARTY.txt"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
