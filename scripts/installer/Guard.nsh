; Included by the pinned adapter in both passes. Paths are data, never command fragments.
Var DBOriginalDir
Var DBGuardTicket
Var DBGuardStatus
Var DBGuardReply
!include "Workspace.nsh"
!ifndef BUILD_UNINSTALLER
  Var DBProtectionRequired
!endif

!macro DB_GUARD_MESSAGES
  !ifndef BUILD_UNINSTALLER
    LangString DBProtectHint 1031 "Andere Windows-Konten können die Programmdateien ändern. Vor dem Update fragt dich das Setup, ob es diesen Ordner schützen darf."
    LangString DBProtectHint 1033 "Other Windows accounts can change the program files. Setup will ask for permission to protect this folder before updating."
    LangString DBProtectConfirm 1031 "Programmordner schützen und hier aktualisieren?$\r$\n$\r$\n$DBInstallLocation$\r$\n$\r$\nNur dein Konto, das Windows-System und Administratoren erhalten Zugriff auf die geprüften Programmordner. Die Rechte des Laufwerks und deiner persönlichen Dateien bleiben unverändert.$\r$\n$\r$\nDer Schutz bleibt auch dann bestehen, wenn das Update später scheitert."
    LangString DBProtectConfirm 1033 "Protect the program folder and update here?$\r$\n$\r$\n$DBInstallLocation$\r$\n$\r$\nOnly your account, Windows SYSTEM and administrators will have access to the verified program folders. Drive and personal file permissions stay unchanged.$\r$\n$\r$\nProtection remains in place even if the update later fails."
  !endif
  LangString DBTempFolder 1031 "Draftbound konnte keinen geschützten temporären Arbeitsordner verwenden. Bitte schließe das Setup und starte es erneut. Wenn der Fehler bleibt, melde den Code dem Support."
  LangString DBTempFolder 1033 "Draftbound could not use a private temporary folder. Close setup and try again. If the problem persists, send the code to support."
  LangString DBAccount 1031 "Das Setup läuft unter einem anderen Windows-Konto. Starte es mit dem Konto, mit dem du am Desktop angemeldet bist."
  LangString DBAccount 1033 "Setup is running under a different Windows account. Run it from the account signed in to the desktop."
  LangString DBElevated 1031 "Draftbound ist für dein Benutzerkonto vorgesehen. Starte das Setup per Doppelklick ohne Administratorrechte."
  LangString DBElevated 1033 "Draftbound is set up for your account. Double-click setup to run without elevation."
  LangString DBMachine 1031 "Eine Installation für alle Benutzer erfordert Administratorrechte mit demselben Konto und den geschützten Draftbound-Ordner unter Programme."
  LangString DBMachine 1033 "An all-users installation requires elevation with the same account and the protected Draftbound folder under Program Files."
  LangString DBTargetAccess 1031 "Der Programmordner ist für diese Installation ungeeignet oder seine Zugriffsrechte konnten nicht bestätigt werden. Lass den Ordner unverändert und melde den Code dem Support."
  LangString DBTargetAccess 1033 "The program folder is unsuitable for this installation or setup could not verify its permissions. Leave it unchanged and send the code to support."
  LangString DBInteractiveSetup 1031 "Diese Ausgabe unterstützt nur die manuelle Installation. Öffne das Setup per Doppelklick."
  LangString DBInteractiveSetup 1033 "This edition requires manual installation. Double-click the setup file to continue."
  LangString DBManual 1031 "Für dieses Update musst du dem Schutz des Programmordners zustimmen. Starte das Setup selbst mit deinem Windows-Konto ohne Administratorrechte."
  LangString DBManual 1033 "This update requires permission to protect the program folder. Run setup manually from your Windows account without elevation."
  LangString DBIncomplete 1031 "Das Update wurde unterbrochen. Einige Programmordner können bereits dauerhaft geschützt sein. Starte Draftbound vorerst nicht. Lass den Ordner unverändert und wende dich an den Support."
  LangString DBIncomplete 1033 "The update stopped. Some program folders may already be permanently protected. Do not start Draftbound yet. Leave the folder intact and contact support."
  LangString DBBlocked 1031 "Draftbound hat den Vorgang zum Schutz deiner Daten gestoppt."
  LangString DBBlocked 1033 "Draftbound stopped to protect your data."
  LangString DBStorageHelp 1031 "Prüfe die Laufwerke und Speicherorte. Sichere Projekte, Backups und Wiederherstellungsdaten extern und überprüfe die Kopie. Trenne persönliche Daten in der App vom Programmordner. Verwende keinen alten Deinstaller."
  LangString DBStorageHelp 1033 "Check your drives and storage settings. Make and verify an external copy of projects, backups and recovery data. Use the app to separate personal data from the program folder. Do not run a legacy uninstaller."
  LangString DBUnknownFiles 1031 "Im registrierten Programmordner wurden unerwartete Dateien oder Unterordner gefunden. Das Update wurde gestoppt. Lass den Ordner unverändert und wende dich an den Support."
  LangString DBUnknownFiles 1033 "The registered program folder contains unexpected files or subfolders. The update stopped. Leave the folder intact and contact support."
  LangString DBOccupied 1031 "Der Programmordner enthält andere Dateien. Lass sie unverändert und wähle für eine Neuinstallation einen leeren, separaten Ordner."
  LangString DBOccupied 1033 "The program folder contains other files. Leave them in place and choose a separate empty folder for a new installation."
  LangString DBInterrupted 1031 "Eine frühere Installation wurde unterbrochen. Lass den Ordner unverändert und wende dich an den Support. Verwende keinen alten Deinstaller."
  LangString DBInterrupted 1033 "A previous installation was interrupted. Leave the folder intact and contact support. Do not run a legacy uninstaller."
  LangString DBPermissions 1031 "Prüfe die Ordnerrechte. Starte das Setup für dein Konto ohne erhöhte Rechte. Für alle Benutzer ist ein geschützter Ordner unter Programme und ein Start als Administrator mit demselben Konto erforderlich."
  LangString DBPermissions 1033 "Check folder permissions. For your account, run setup without elevation. For all users, run as administrator with the same account and use a protected folder under Program Files."
  LangString DBExisting 1031 "Die registrierte Installation konnte nicht eindeutig geprüft werden. Prüfe Version und Programmordner. Sichere deine Daten extern. Verwende keinen alten Deinstaller."
  LangString DBExisting 1033 "The registered installation could not be verified. Check the version and program folder. Back up your data externally. Do not run a legacy uninstaller."
!macroend

!macro DB_REPORT_STOP
  ${IfNot} ${Silent}
    StrCpy $R0 "$(DBStorageHelp)"
    ${If} $DBGuardStatus == "18"
      StrCpy $R0 "$(DBInteractiveSetup)"
    ${ElseIf} $DBGuardStatus == "21"
      StrCpy $R0 "$(DBManual)"
    ${ElseIf} $DBGuardStatus == "22"
      StrCpy $R0 "$(DBIncomplete)"
    ${ElseIf} $DBGuardStatus == "13"
      StrCpy $R0 "$(DBOccupied)"
      !ifndef BUILD_UNINSTALLER
        ${If} $DBInstallLocation != ""
          StrCpy $R0 "$(DBUnknownFiles)"
        ${EndIf}
      !endif
    ${ElseIf} $DBGuardStatus == "14"
      StrCpy $R0 "$(DBInterrupted)"
    ${ElseIf} $DBGuardStatus == "15"
    ${OrIf} $DBGuardStatus == "16"
      StrCpy $R0 "$(DBExisting)"
    ${ElseIf} $DBGuardStatus == "1"
    ${OrIf} $DBGuardStatus == "11"
      StrCpy $R0 "$(DBPermissions)"
    ${ElseIf} $DBGuardStatus == "17"
      StrCpy $R0 "$(DBTargetAccess)"
    ${ElseIf} $DBGuardStatus == "23"
      StrCpy $R0 "$(DBTempFolder)"
    ${ElseIf} $DBGuardStatus == "24"
      StrCpy $R0 "$(DBAccount)"
    ${ElseIf} $DBGuardStatus == "25"
      StrCpy $R0 "$(DBElevated)"
    ${ElseIf} $DBGuardStatus == "26"
      StrCpy $R0 "$(DBMachine)"
    ${EndIf}
    MessageBox MB_OK|MB_ICONSTOP "$(DBBlocked)$\r$\n$\r$\n$R0$\r$\n$\r$\nDraftbound · $DBGuardStatus"
  ${EndIf}
  SetErrorLevel 1
!macroend

!macro DB_STOP
  !insertmacro DB_REPORT_STOP
  Quit
!macroend

; This NSIS runtime recursively cleans the plugin tree on Quit. On a
; rejected directory we cannot attest that tree. Leave it untouched.
!macro DB_REFUSE_WORKSPACE
  !insertmacro DB_REPORT_STOP
  System::Call 'kernel32::ExitProcess(i 1)'
!macroend

!macro DB_CHECK_INVOCATION
  ${If} ${isUpdated}
    StrCpy $DBGuardStatus "18"
    !insertmacro DB_STOP
  ${EndIf}
  !ifndef BUILD_UNINSTALLER
    ${If} ${Silent}
      SetErrorLevel 1
      Quit
    ${EndIf}
  !endif
!macroend

!macro DB_INIT_GUARD
  StrCpy $DBGuardStatus "1"
  ${If} ${UAC_IsInnerInstance}
    !insertmacro DB_STOP
  ${EndIf}
  !ifdef BUILD_UNINSTALLER
    StrCpy $DBOriginalDir "$INSTDIR"
  !else
    StrCpy $DBOriginalDir ""
  !endif
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  !insertmacro GetDParameter $R0
  !insertmacro DB_SET_PROCESS_ENV "DB_OVERRIDE" "$R0"
  !insertmacro DB_SET_PROCESS_ENV "DB_ORIGINAL" "$DBOriginalDir"
  !insertmacro DB_SET_PROCESS_ENV "DB_IMAGE" "$EXEPATH"
  System::Call 'kernel32::GetCurrentProcessId() i.r0'
  !insertmacro DB_SET_PROCESS_ENV "DB_INSTALLER_PID" "$0"
  !insertmacro DB_SET_PROCESS_ENV "DB_ALT_KEY" ""
  !ifdef UNINSTALL_REGISTRY_KEY_2
    !insertmacro DB_SET_PROCESS_ENV "DB_ALT_KEY" "${UNINSTALL_REGISTRY_KEY_2}"
  !endif
  !insertmacro DB_SET_PROCESS_ENV "DB_REQUEST" ""
  ${GetParameters} $R0
  ${GetOptions} $R0 "/currentuser" $R1
  ${IfNot} ${Errors}
  ${OrIf} ${isForCurrentUser}
    !insertmacro DB_SET_PROCESS_ENV "DB_REQUEST" "CurrentUser"
    ${GetOptions} $R0 "/allusers" $R1
    ${IfNot} ${Errors}
    ${OrIf} ${isForAllUsers}
      !insertmacro DB_STOP
    ${EndIf}
  ${Else}
    ${GetOptions} $R0 "/allusers" $R1
    ${IfNot} ${Errors}
    ${OrIf} ${isForAllUsers}
      !insertmacro DB_SET_PROCESS_ENV "DB_REQUEST" "all"
    ${EndIf}
  ${EndIf}
  !insertmacro DB_SET_PROCESS_ENV "DB_UPDATING" "0"
  !insertmacro DB_SET_PROCESS_ENV "DB_NO_DESKTOP" "0"
  ${If} ${isNoDesktopShortcut}
    !insertmacro DB_SET_PROCESS_ENV "DB_NO_DESKTOP" "1"
  ${EndIf}
  ; An inherited environment or command line can never authorize protection.
  !insertmacro DB_SET_PROCESS_ENV "DB_PROTECT" "0"
  !insertmacro DB_SET_PROCESS_ENV "DB_INTERACTIVE" "0"
  !ifndef BUILD_UNINSTALLER
    StrCpy $DBProtectionRequired "0"
    ${IfNot} ${Silent}
    ${AndIfNot} ${isUpdated}
      !insertmacro DB_SET_PROCESS_ENV "DB_INTERACTIVE" "1"
    ${EndIf}
  !endif
  StrCpy $DBGuardTicket ""
!macroend

!macro DB_GUARD PHASE
  !insertmacro DB_SET_PROCESS_ENV "DB_DESTINATION" "$INSTDIR"
  !insertmacro DB_SET_PROCESS_ENV "DB_SCOPE" "$installMode"
  !insertmacro DB_SET_PROCESS_ENV "DB_TICKET" "$DBGuardTicket"
  ; Use a new private child for each call. Never carry directory pins across UI pages.
  !if "${PHASE}" == "inspect"
    !insertmacro DB_WORKSPACE_OPEN dbi
  !else if "${PHASE}" == "prepare"
    !insertmacro DB_WORKSPACE_OPEN dbp
  !else
    !insertmacro DB_WORKSPACE_OPEN dbx
  !endif
  ${If} $DBGuardStatus != "0"
    ; DB_WORKSPACE_OPEN has already released all pins on refusal.
    !insertmacro DB_REFUSE_WORKSPACE
  ${EndIf}
  StrCpy $DBGuardStatus "23"
  StrCpy $DBGuardReply ""
  ClearErrors
  SetOutPath "$DBWorkspace"
  IfErrors DBRelease_${PHASE}
  SetOverwrite try
  File "/oname=Draftbound.Guard.exe" "${DB_GUARD_FILE}"
  IfErrors DBRelease_${PHASE}
  !if "${PHASE}" == "install"
    ; Only stage the application after prepare and the normal process shutdown.
    SetCompress off
    File "/oname=payload.7z" "${APP_64}"
    SetCompress "${COMPRESS}"
    IfErrors DBRelease_${PHASE}
    SetOutPath "$DBWorkspace\payload"
    IfErrors DBRelease_${PHASE}
    Nsis7z::Extract "$DBWorkspace\payload.7z"
    IfErrors DBRelease_${PHASE}
    File "/oname=uninstallerIcon.ico" "${UNINSTALLER_ICON}"
    IfErrors DBRelease_${PHASE}
    File "/oname=${UNINSTALL_FILENAME}" "${UNINSTALLER_OUT_FILE}"
    IfErrors DBRelease_${PHASE}
    SetOutPath "$DBWorkspace"
    IfErrors DBRelease_${PHASE}
    CreateShortcut "$DBWorkspace\Draftbound.lnk" "$appExe" "" "$appExe"
    IfErrors DBRelease_${PHASE}
  !endif
  SetOverwrite on
  ${StdUtils.HashFile} $R0 "SHA2-512" "$DBWorkspace\Draftbound.Guard.exe"
  ${If} $R0 != "${DB_GUARD_HASH}"
    StrCpy $DBGuardStatus "2"
    Goto DBRelease_${PHASE}
  ${EndIf}
  nsExec::ExecToStack /TIMEOUT=180000 '"$DBWorkspace\Draftbound.Guard.exe" ${PHASE}'
  Pop $DBGuardStatus
  Pop $DBGuardReply
  DBRelease_${PHASE}:
  ; Keep OUTDIR scoped to plugins. Release the current directory reference
  ; so NSIS can remove its entire temporary tree at shutdown.
  SetOutPath "$PLUGINSDIR"
  System::Call 'kernel32::SetCurrentDirectoryW(w "$SYSDIR") i.s'
  Pop $R0
  !insertmacro DB_WORKSPACE_CLOSE
  StrLen $R0 "$DBGuardReply"
  !if "${PHASE}" == "inspect"
    ${If} $DBGuardStatus == "0"
    ${AndIf} $R0 == 97
      StrCpy $R1 "$DBGuardReply" 1
      ${If} $R1 != "P"
      ${OrIf} ${Silent}
      ${OrIf} ${isUpdated}
        StrCpy $DBGuardStatus "21"
        !insertmacro DB_STOP
      ${EndIf}
      StrCpy $DBProtectionRequired "1"
      StrCpy $DBGuardReply "$DBGuardReply" "" 1
      StrLen $R0 "$DBGuardReply"
    ${EndIf}
  !endif
  ${If} $DBGuardStatus != "0"
  ${OrIf} $R0 != 96
    !insertmacro DB_STOP
  ${EndIf}
  StrCpy $DBGuardTicket "$DBGuardReply"
!macroend

!macro DB_INSTALL
  ${If} $DBInstallLocation != ""
    ${If} $DBUpdateAccepted != "1"
    ${OrIf} $INSTDIR != $DBInstallLocation
      StrCpy $DBGuardStatus "3"
      !insertmacro DB_STOP
    ${EndIf}
  ${EndIf}
  StrCpy $appExe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  !insertmacro DB_SET_PROCESS_ENV "DB_REGISTERED" "$DBInstallLocation"
  !insertmacro DB_GUARD prepare
  !insertmacro CHECK_APP_RUNNING
  !insertmacro DB_GUARD install
  StrCpy $launchLink "$appExe"
!macroend

!ifdef BUILD_UNINSTALLER
  Function un.onInit
    !insertmacro DB_CHECK_INVOCATION
    !insertmacro check64BitAndSetRegView
    !insertmacro DB_INIT_GUARD
    !insertmacro initMultiUser
  FunctionEnd

  Section "un.Uninstall"
    SectionIn RO
    !insertmacro DB_GUARD prepare
    !insertmacro CHECK_APP_RUNNING
    !insertmacro DB_GUARD remove
  SectionEnd
!endif
