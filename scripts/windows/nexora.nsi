Unicode true
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID zlib
CRCCheck force
!include "MUI2.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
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
  InstallDir ""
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
  LangString LaunchError ${LANG_RUSSIAN} "Не удалось запустить ${NAME}. Проверьте место на диске и разрешения Windows."
  LangString LaunchError ${LANG_ENGLISH} "Could not start ${NAME}. Check disk space and Windows permissions."
!else
  LangString InUse ${LANG_RUSSIAN} "Закройте ${NAME} и повторите попытку."
  LangString InUse ${LANG_ENGLISH} "Close ${NAME} and try again."
!endif

!ifndef Portable
Var AllUsers
Var DesktopLink
Var OwnedLink
Var Ticket
Var Worker
!endif
Var Interactive
Var Signal
!macro Step value
!ifndef Portable
  !if ${value} > 0
  !if ${value} < 100
    ${If} $Worker != ""
      WriteRegStr HKLM "${ARP}" "SetupProgress" "$Worker:${value}"
    ${EndIf}
  !endif
  !endif
!endif
  ${If} $Interactive == 1
    FileOpen $Signal "$PLUGINSDIR\step" w
    FileWrite $Signal "${value}"
    FileClose $Signal
  ${EndIf}
!macroend

Var Ticks
; Не оставляем NSIS в ожидании после аварийного закрытия окна.
!macro CheckWindow
  IntOp $Ticks $Ticks + 1
  ${If} $Ticks >= 300
    StrCpy $Ticks 0
    ${IfNot} ${FileExists} "$PLUGINSDIR\alive"
      SetErrorLevel 1
      Quit
    ${EndIf}
    Delete "$PLUGINSDIR\alive"
  ${EndIf}
!macroend

Function WaitForWindow
  ${If} $Interactive == 1
    StrCpy $Ticks 0
    ${Do}
      ${If} ${FileExists} "$PLUGINSDIR\closed"
        ${ExitDo}
      ${EndIf}
      !insertmacro CheckWindow
      Sleep 100
    ${Loop}
    Sleep 200
  ${EndIf}
FunctionEnd

!ifndef Portable
!include "setup.nsh"
!endif

Function .onInstFailed
!ifndef Portable
  Call ClearProgress
!endif
  !insertmacro Step -1
  Call WaitForWindow
  SetErrorLevel 1
FunctionEnd

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "${NAME} requires 64-bit Windows." /SD IDOK
    Abort
  ${EndIf}
  SetRegView 64
  SetShellVarContext current
  InitPluginsDir
!ifdef Portable
  StrCpy $INSTDIR "$PLUGINSDIR\Nexora"
  System::Call 'kernel32::SetEnvironmentVariableW(w "NEXORA_PORTABLE", w "1")'
  StrCpy $1 "Portable"
!else
  Call InitSetup
  StrCpy $1 "Setup"
!endif
  IfSilent skipWindow
  SetSilent silent
  SetOutPath "$PLUGINSDIR"
  File /oname=SetupUI.exe "${WINDOW}"
  System::Call 'kernel32::GetCurrentProcessId() i.r0'
  ClearErrors
  Exec '"$PLUGINSDIR\SetupUI.exe" $1 "$INSTDIR" $0 "$PROGRAMFILES64\${NAME}" "${ARP}"'
  IfErrors failedWindow
  StrCpy $Interactive 1
  StrCpy $Ticks 0
  ${Do}
    IfFileExists "$PLUGINSDIR\error" failedWindow
    IfFileExists "$PLUGINSDIR\closed" cancelWindow
    IfFileExists "$PLUGINSDIR\begin" skipWindow
    !insertmacro CheckWindow
    Sleep 100
  ${Loop}
failedWindow:
  MessageBox MB_ICONSTOP "${NAME} requires WebView2."
  Abort
cancelWindow:
  SetErrorLevel 0
  Quit
skipWindow:
!ifndef Portable
  ${If} $Interactive == 1
    Call ReadSetup
  ${EndIf}
!endif
FunctionEnd

Section
!ifdef Portable
  ; NSIS owns this temporary folder until ExecWait returns.
  SetDetailsPrint none
  !insertmacro Payload
  !insertmacro Step 100
  Call WaitForWindow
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
  Call PrepareInstall
  ${If} $AllUsers == 1
  ${AndIf} $Interactive == 1
    ; Окно и запуск приложения остаются у исходного пользователя.
    Call InstallForEveryone
  ${Else}
    !insertmacro Payload
    !insertmacro Step 98
    Call RegisterInstall
  ${EndIf}
  !insertmacro Step 100
  Call WaitForWindow
  ${If} $Interactive == 1
  ${AndIf} ${FileExists} "$PLUGINSDIR\launch"
    SetOutPath "$INSTDIR"
    Exec '"$INSTDIR\${APP}"'
  ${EndIf}
!endif
SectionEnd

!ifndef Portable
Section "Uninstall"
  SetRegView 64
  ${If} $AllUsers == 1
    SetShellVarContext all
  ${Else}
    SetShellVarContext current
  ${EndIf}
  ReadRegStr $0 SHCTX "${ARP}" "InstallLocation"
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
  ReadRegDWORD $0 SHCTX "${ARP}" "DesktopShortcut"
  ${If} $0 == 1
    Delete "$DESKTOP\${NAME}.lnk"
  ${EndIf}
  DeleteRegKey SHCTX "${ARP}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
!endif
