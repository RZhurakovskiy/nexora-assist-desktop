Unicode true
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID zlib
CRCCheck force
!include "MUI2.nsh"
!include "x64.nsh"
!include "${PAYLOAD}"
!define NAME "Nexora Assistant Desktop"
!define APP "nexora-assist-desktop.exe"
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\NexoraAssistDesktop"
!define MUI_ICON "${ICONFILE}"
Name "${NAME}"
OutFile "${OUTPUT}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${NAME}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Nexora"

!ifdef Portable
  VIAddVersionKey "FileDescription" "${NAME} Portable"
  Caption "${NAME} Portable"
  AutoCloseWindow true
  ShowInstDetails nevershow
  !define MUI_INSTFILESPAGE_HEADER_TEXT "${NAME} Portable"
  !define MUI_INSTFILESPAGE_HEADER_SUBTEXT "$(Preparing)"
  !insertmacro MUI_PAGE_INSTFILES
!else
  VIAddVersionKey "FileDescription" "${NAME} Setup"
  InstallDir "$LOCALAPPDATA\Programs\${NAME}"
  !define MUI_UNICON "${ICONFILE}"
  !define MUI_ABORTWARNING
  !insertmacro MUI_PAGE_WELCOME
  !insertmacro MUI_PAGE_INSTFILES
  !define MUI_FINISHPAGE_RUN "$INSTDIR\${APP}"
  !insertmacro MUI_PAGE_FINISH
  !insertmacro MUI_UNPAGE_CONFIRM
  !insertmacro MUI_UNPAGE_INSTFILES
!endif
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Russian"

!ifdef Portable
  LangString Preparing ${LANG_RUSSIAN} "Готовим приложение и движок Codex к запуску…"
  LangString Preparing ${LANG_ENGLISH} "Preparing the app and Codex engine…"
  LangString LaunchError ${LANG_RUSSIAN} "Не удалось запустить Nexora. Проверьте место на диске и разрешения Windows."
  LangString LaunchError ${LANG_ENGLISH} "Could not start Nexora. Check disk space and Windows permissions."
!else
  LangString Taken ${LANG_RUSSIAN} "Папка приложения уже занята. Проверьте путь $INSTDIR."
  LangString Taken ${LANG_ENGLISH} "The application directory is in use. Check $INSTDIR."
  LangString InUse ${LANG_RUSSIAN} "Закройте Nexora и повторите попытку."
  LangString InUse ${LANG_ENGLISH} "Close Nexora and try again."
!endif

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Nexora requires 64-bit Windows." /SD IDOK
    Abort
  ${EndIf}
  SetRegView 64
  SetShellVarContext current
FunctionEnd

Section
!ifdef Portable
  ; NSIS owns this temporary folder until ExecWait returns.
  InitPluginsDir
  StrCpy $INSTDIR "$PLUGINSDIR\Nexora"
  SetDetailsPrint none
  !insertmacro Payload
  HideWindow
  ClearErrors
  ExecWait '"$INSTDIR\${APP}"' $0
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "$(LaunchError)" /SD IDOK
    SetErrorLevel 1
  ${Else}
    SetErrorLevel $0
  ${EndIf}
  SetOutPath "$TEMP"
!else
  ReadRegStr $0 HKCU "${ARP}" "InstallLocation"
  ${If} $0 != ""
  ${AndIf} $0 != $INSTDIR
    MessageBox MB_ICONSTOP "$(Taken)" /SD IDOK
    Abort
  ${EndIf}
  ${If} $0 == ""
  ${AndIf} ${FileExists} "$INSTDIR\*.*"
    MessageBox MB_ICONSTOP "$(Taken)" /SD IDOK
    Abort
  ${EndIf}
  !insertmacro Payload
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\${NAME}.lnk" "$INSTDIR\${APP}"
  WriteRegStr HKCU "${ARP}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${ARP}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${ARP}" "Publisher" "Nexora"
  WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${ARP}" "DisplayIcon" "$INSTDIR\${APP}"
  WriteRegStr HKCU "${ARP}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${ARP}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${ARP}" "NoModify" 1
  WriteRegDWORD HKCU "${ARP}" "NoRepair" 1
!endif
SectionEnd

!ifndef Portable
Section "Uninstall"
  SetRegView 64
  SetShellVarContext current
  ReadRegStr $0 HKCU "${ARP}" "InstallLocation"
  ${If} $0 != $INSTDIR
    Abort
  ${EndIf}
  Delete "$INSTDIR\${APP}"
  ${If} ${FileExists} "$INSTDIR\${APP}"
    MessageBox MB_ICONSTOP "$(InUse)" /SD IDOK
    Abort
  ${EndIf}
  !insertmacro RemovePayload
  Delete "$SMPROGRAMS\${NAME}.lnk"
  DeleteRegKey HKCU "${ARP}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
!endif
