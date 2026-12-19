; Параметры относятся только к Setup. В /S выбор папки передаётся
; последним параметром /D=..., а общая установка требует уже повышенных прав.
Function InitSetup
  StrCpy $AllUsers 0
  StrCpy $LANGUAGE ${LANG_RUSSIAN}
  ${If} ${Silent}
    ${GetParameters} $R0
    ${GetOptions} $R0 "/ALLUSERS" $0
    ${IfNot} ${Errors}
      StrCpy $AllUsers 1
      SetShellVarContext all
      UserInfo::GetAccountType
      Pop $0
      ${If} $0 != "Admin"
        SetErrorLevel 1
        Quit
      ${EndIf}
      ${GetOptions} $R0 "/REPORT=" $Worker
    ${EndIf}
    ${GetOptions} $R0 "/DESKTOP=" $DesktopLink
    ${If} ${Errors}
      ReadRegDWORD $DesktopLink SHCTX "${ARP}" "DesktopShortcut"
      ${If} ${Errors}
        StrCpy $DesktopLink 0
      ${EndIf}
    ${EndIf}
    ${GetOptions} $R0 "/LANG=" $0
    ${If} ${Errors}
      ReadRegDWORD $0 SHCTX "${ARP}" "InstallerLanguage"
    ${EndIf}
    ${If} $0 == ${LANG_ENGLISH}
      StrCpy $LANGUAGE ${LANG_ENGLISH}
    ${EndIf}
    ${If} $INSTDIR == ""
      ReadRegStr $INSTDIR SHCTX "${ARP}" "InstallLocation"
    ${EndIf}
  ${EndIf}
  ${If} $INSTDIR == ""
    ${If} $AllUsers == 1
      StrCpy $INSTDIR "$PROGRAMFILES64\${NAME}"
    ${Else}
      StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${NAME}"
    ${EndIf}
  ${EndIf}
  ClearErrors
FunctionEnd

Function ReadSetup
  ClearErrors
  ReadINIStr $INSTDIR "$PLUGINSDIR\options.ini" "Setup" "Path"
  ReadINIStr $AllUsers "$PLUGINSDIR\options.ini" "Setup" "AllUsers"
  ReadINIStr $DesktopLink "$PLUGINSDIR\options.ini" "Setup" "Desktop"
  ReadINIStr $LANGUAGE "$PLUGINSDIR\options.ini" "Setup" "Language"
  ReadINIStr $Ticket "$PLUGINSDIR\options.ini" "Setup" "Ticket"
  ${If} ${Errors}
  ${OrIf} $Ticket == ""
    Call SetupError
  ${EndIf}
FunctionEnd

Function ClearProgress
  ${If} $Worker != ""
    DeleteRegValue HKLM "${ARP}" "SetupProgress"
    DeleteRegKey /ifempty HKLM "${ARP}"
  ${EndIf}
FunctionEnd

Function SetupError
  !insertmacro Step -1
  Call WaitForWindow
  SetErrorLevel 1
  Quit
FunctionEnd

Function PrepareInstall
  ${If} $AllUsers == 1
    SetShellVarContext all
  ${ElseIf} $AllUsers != 0
    Call SetupError
  ${EndIf}
  ${If} $DesktopLink != 0
  ${AndIf} $DesktopLink != 1
    Call SetupError
  ${EndIf}
  ${If} $LANGUAGE != ${LANG_RUSSIAN}
  ${AndIf} $LANGUAGE != ${LANG_ENGLISH}
    Call SetupError
  ${EndIf}

  ; Повторяем проверку и в отдельном процессе с повышенными правами.
  StrLen $0 $INSTDIR
  StrCpy $1 $INSTDIR 2 1
  ${If} $0 <= 3
  ${OrIf} $0 > 200
  ${OrIf} $1 != ":\"
    Goto occupied
  ${EndIf}
  ; Встроенная команда NSIS требует уже существующую папку.
  StrCpy $1 $INSTDIR
  System::Call 'kernel32::GetFullPathNameW(w r1, i ${NSIS_MAX_STRLEN}, w .r0, p 0) i.r2'
  ${If} $2 == 0
  ${OrIf} $0 != $INSTDIR
    Goto occupied
  ${EndIf}
  ${DoWhile} $1 != ""
    System::Call 'kernel32::GetFileAttributesW(w r1) i.r2'
    ${If} $2 != -1
      ; Только каталоги (0x10), без точек повторной обработки (0x400).
      IntOp $2 $2 & 0x410
      ${If} $2 <> 0x10
        Goto occupied
      ${EndIf}
    ${EndIf}
    ${GetParent} "$1" $1
  ${Loop}
  ReadRegStr $0 SHCTX "${ARP}" "InstallLocation"
  ${If} $0 != ""
    ${If} $0 != $INSTDIR
      Goto occupied
    ${EndIf}
  ${ElseIf} ${FileExists} "$INSTDIR\*.*"
    ; FindFirst возвращает также точки для пустой папки.
    FindFirst $1 $2 "$INSTDIR\*"
    ${DoWhile} $2 != ""
      ${If} $2 != "."
      ${AndIf} $2 != ".."
        FindClose $1
        Goto occupied
      ${EndIf}
      FindNext $1 $2
    ${Loop}
    FindClose $1
  ${EndIf}
  ReadRegDWORD $OwnedLink SHCTX "${ARP}" "DesktopShortcut"
  ${If} $DesktopLink == 1
  ${AndIf} $OwnedLink != 1
  ${AndIf} ${FileExists} "$DESKTOP\${NAME}.lnk"
    !insertmacro Step -4
    Call WaitForWindow
    SetErrorLevel 1
    Quit
  ${EndIf}
  ClearErrors
  Return
occupied:
  !insertmacro Step -2
  Call WaitForWindow
  SetErrorLevel 1
  Quit
FunctionEnd

Function InstallForEveryone
  ; Повышаем только процесс записи. Не передаём ему временный каталог окна.
  SetOutPath "$SYSDIR"
  ClearErrors
  ExecShellWait "runas" "$EXEPATH" '/S /ALLUSERS /REPORT=$Ticket /LANG=$LANGUAGE /DESKTOP=$DesktopLink /D=$INSTDIR' SW_HIDE
  ${If} ${Errors}
    !insertmacro Step -3
    Call WaitForWindow
    SetErrorLevel 1
    Quit
  ${EndIf}
  ; ExecShellWait подтверждает запуск, но не сообщает код завершения.
  ReadRegStr $0 HKLM "${ARP}" "InstallSession"
  ReadRegStr $1 HKLM "${ARP}" "InstallLocation"
  ${If} $0 != $Ticket
  ${OrIf} $1 != $INSTDIR
    Call SetupError
  ${EndIf}
FunctionEnd

Function RegisterInstall
  ClearErrors
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\${NAME}.lnk" "$INSTDIR\${APP}"
  ${If} $DesktopLink == 1
    CreateShortcut "$DESKTOP\${NAME}.lnk" "$INSTDIR\${APP}"
  ${ElseIf} $OwnedLink == 1
    Delete "$DESKTOP\${NAME}.lnk"
  ${EndIf}
  WriteRegStr SHCTX "${ARP}" "DisplayName" "${NAME}"
  WriteRegStr SHCTX "${ARP}" "DisplayVersion" "${VERSION}"
  WriteRegStr SHCTX "${ARP}" "Publisher" "Nexora"
  WriteRegStr SHCTX "${ARP}" "InstallLocation" "$INSTDIR"
  WriteRegStr SHCTX "${ARP}" "DisplayIcon" "$INSTDIR\${APP}"
  WriteRegStr SHCTX "${ARP}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr SHCTX "${ARP}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD SHCTX "${ARP}" "NoModify" 1
  WriteRegDWORD SHCTX "${ARP}" "NoRepair" 1
  WriteRegDWORD SHCTX "${ARP}" "DesktopShortcut" $DesktopLink
  WriteRegDWORD SHCTX "${ARP}" "InstallerLanguage" $LANGUAGE
  ${If} ${Errors}
    Abort
  ${EndIf}
  ${If} $Worker != ""
    WriteRegStr HKLM "${ARP}" "InstallSession" "$Worker"
    Call ClearProgress
  ${EndIf}
FunctionEnd

Function un.onInit
  SetRegView 64
  SetShellVarContext current
  StrCpy $AllUsers 0
  ReadRegStr $0 HKLM "${ARP}" "InstallLocation"
  ${If} $0 == $INSTDIR
    StrCpy $AllUsers 1
    SetShellVarContext all
    UserInfo::GetAccountType
    Pop $0
    ${If} $0 != "Admin"
      ${If} ${Silent}
        SetErrorLevel 1
        Quit
      ${EndIf}
      SetOutPath "$SYSDIR"
      ExecShell "runas" "$INSTDIR\Uninstall.exe"
      ${If} ${Errors}
        SetErrorLevel 1
      ${EndIf}
      Quit
    ${EndIf}
  ${EndIf}
  ReadRegDWORD $0 SHCTX "${ARP}" "InstallerLanguage"
  ${If} $0 == ${LANG_RUSSIAN}
  ${OrIf} $0 == ${LANG_ENGLISH}
    StrCpy $LANGUAGE $0
  ${EndIf}
  ClearErrors
FunctionEnd
