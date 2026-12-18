!ifndef DB_GUARD_ADAPTER
  !error "Draftbound setup requires the protected two-pass build wrapper."
!endif
!include "${BUILD_RESOURCES_DIR}\installer-running.nsh"
!ifndef BUILD_UNINSTALLER
  !define MUI_DIRECTORYPAGE_TEXT_TOP "$(DBFolderHint)"
  !define MUI_DIRECTORYPAGE_TEXT_DESTINATION "$(DBFolderLabel)"
  !macro customFinishPage
    Function StartApp
      ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
    FunctionEnd
    !define MUI_FINISHPAGE_TITLE "$(DBFinishTitle)"
    !define MUI_FINISHPAGE_TEXT "$(DBFinishHint)"
    !define MUI_FINISHPAGE_RUN
    !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
    !insertmacro MUI_PAGE_FINISH
  !macroend
!endif
!include "${BUILD_RESOURCES_DIR}\installer-version.nsh"
!macro customHeader
  BrandingText "${PRODUCT_NAME} ${DB_RELEASE_VERSION}"
  !ifndef BUILD_UNINSTALLER
    LangString DBFolderHint 1031 "Wähle einen leeren Ordner nur für Draftbound. Projekte und Sicherungen gehören an einen anderen Ort. Den Projektordner wählst du beim ersten Start."
    LangString DBFolderHint 1033 "Choose an empty folder for Draftbound only. Keep projects and backups elsewhere. Choose your project folder when you first open the app."
    LangString DBFolderLabel 1031 "Programmordner"
    LangString DBFolderLabel 1033 "Program folder"
    LangString DBFinishTitle 1031 "Draftbound ist bereit"
    LangString DBFinishTitle 1033 "Draftbound is ready"
    LangString DBFinishHint 1031 "In der Bibliothek findest du deine Projekte und die Einstellungen für Speicherorte und Sicherungen."
    LangString DBFinishHint 1033 "Open the library to find your projects and manage storage and backups."
  !endif
  !insertmacro DB_GUARD_MESSAGES
!macroend
!ifndef BUILD_UNINSTALLER

  !include "WordFunc.nsh"
  !include "nsDialogs.nsh"
  !include "WinMessages.nsh"
  !insertmacro VersionCompare

  Var DBInstallLocation
  Var DBInstallRoot
  Var DBHKCUPath
  Var DBHKLMPath
  Var DBInstalledVersion
  Var DBInstalledBuildVersion
  Var DBVersionOrder
  Var DBBuildVersionOrder
  Var DBUpdateAccepted
  Var DBUpdateDialog

  !macro customInit
    StrCpy $DBInstallLocation ""
    StrCpy $DBInstallRoot ""
    StrCpy $DBHKCUPath ""
    StrCpy $DBHKLMPath ""
    StrCpy $DBInstalledVersion ""
    StrCpy $DBInstalledBuildVersion ""
    StrCpy $DBUpdateAccepted "0"

    # Inspect both registry hives independently so /currentuser or /allusers
    # cannot silently select one of two existing Draftbound installations.
    ReadRegStr $DBHKCUPath HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ReadRegStr $DBHKLMPath HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation

    ${If} $DBHKCUPath != ""
    ${AndIf} $DBHKLMPath != ""
      ${IfNot} ${Silent}
        ${If} $LANGUAGE == ${DB_LANG_GERMAN}
          MessageBox MB_OK|MB_ICONSTOP "Es wurden Draftbound-Installationen für den aktuellen Benutzer und für alle Benutzer gefunden. Um eine zweite Installation zu verhindern, wurde dieses Setup beendet."
        ${Else}
          MessageBox MB_OK|MB_ICONSTOP "Draftbound installations were found for both the current user and all users. This setup has stopped to avoid creating a second installation."
        ${EndIf}
      ${EndIf}
      SetErrorLevel 1
      Quit
    ${ElseIf} $DBHKCUPath != ""
      StrCpy $DBInstallRoot "HKCU"
      StrCpy $DBInstallLocation "$DBHKCUPath"
      ReadRegStr $DBInstalledVersion HKCU "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
    ${ElseIf} $DBHKLMPath != ""
      StrCpy $DBInstallRoot "HKLM"
      StrCpy $DBInstallLocation "$DBHKLMPath"
      ReadRegStr $DBInstalledVersion HKLM "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
    ${Else}
      Goto DraftboundCustomInitDone
    ${EndIf}

    # Validate the registration and target before reading executable metadata.
    !insertmacro DB_SET_PROCESS_ENV "DB_REGISTERED" "$DBInstallLocation"
    !insertmacro DB_GUARD inspect
    # Read the executable version for every existing installation. DisplayVersion
    # has historically omitted the corrective revision, while the PE version
    # records all four Windows version components.
    ClearErrors
    GetDLLVersion "$DBInstallLocation\${APP_EXECUTABLE_FILENAME}" $R0 $R1
    ${IfNot} ${Errors}
      IntOp $R2 $R0 >> 16
      IntOp $R2 $R2 & 0x0000FFFF
      IntOp $R3 $R0 & 0x0000FFFF
      IntOp $R4 $R1 >> 16
      IntOp $R4 $R4 & 0x0000FFFF
      IntOp $R5 $R1 & 0x0000FFFF
      StrCpy $DBInstalledBuildVersion "$R2.$R3.$R4.$R5"
      ${If} $DBInstalledVersion == ""
        StrCpy $DBInstalledVersion "$DBInstalledBuildVersion"
      ${EndIf}
    ${EndIf}

    ${If} $DBInstalledBuildVersion == ""
      Goto DraftboundVersionCompareFailed
    ${EndIf}
    StrCpy $INSTDIR "$DBInstallLocation"

    ${If} $DBInstalledVersion != ""
      ${VersionCompare} "$DBInstalledVersion" "${DB_RELEASE_VERSION}" $DBVersionOrder
      ${If} $DBVersionOrder != "0"
      ${AndIf} $DBVersionOrder != "1"
      ${AndIf} $DBVersionOrder != "2"
        Goto DraftboundVersionCompareFailed
      ${EndIf}

      # Keep the most protective result from the registered version and the
      # executable: either source can prevent a downgrade, while the PE version
      # decides whether a same-public-version corrective update is newer.
      ${If} $DBVersionOrder == "1"
        Goto DraftboundNewerInstall
      ${EndIf}
      ${VersionCompare} "$DBInstalledBuildVersion" "${DB_WINDOWS_BUILD_VERSION}" $DBBuildVersionOrder
      ${If} $DBBuildVersionOrder != "0"
      ${AndIf} $DBBuildVersionOrder != "1"
      ${AndIf} $DBBuildVersionOrder != "2"
        Goto DraftboundVersionCompareFailed
      ${EndIf}
      StrCpy $DBVersionOrder "$DBBuildVersionOrder"

      ${If} $DBVersionOrder == "0"
        ${IfNot} ${Silent}
          ${If} $LANGUAGE == ${DB_LANG_GERMAN}
            MessageBox MB_OK|MB_ICONINFORMATION "Draftbound ${DB_RELEASE_VERSION} ist bereits installiert."
          ${Else}
            MessageBox MB_OK|MB_ICONINFORMATION "Draftbound ${DB_RELEASE_VERSION} is already installed."
          ${EndIf}
        ${EndIf}
        SetErrorLevel 0
        Quit
      ${ElseIf} $DBVersionOrder == "1"
        Goto DraftboundNewerInstall
      ${ElseIf} $DBVersionOrder != "2"
        Goto DraftboundVersionCompareFailed
      ${EndIf}
    ${EndIf}

    Goto DraftboundCustomInitDone

    DraftboundNewerInstall:
    ${IfNot} ${Silent}
      ${If} $LANGUAGE == ${DB_LANG_GERMAN}
        MessageBox MB_OK|MB_ICONSTOP "Eine neuere Draftbound-Version ($DBInstalledVersion) ist bereits installiert. Dieses Setup kann kein Downgrade auf Version ${DB_RELEASE_VERSION} durchführen."
      ${Else}
        MessageBox MB_OK|MB_ICONSTOP "A newer Draftbound version ($DBInstalledVersion) is already installed. This setup cannot downgrade it to version ${DB_RELEASE_VERSION}."
      ${EndIf}
    ${EndIf}
    SetErrorLevel 1
    Quit

    DraftboundVersionCompareFailed:
    ${IfNot} ${Silent}
      ${If} $LANGUAGE == ${DB_LANG_GERMAN}
        MessageBox MB_OK|MB_ICONSTOP "Die installierte Draftbound-Version konnte nicht sicher verglichen werden. Dieses Setup wurde beendet."
      ${Else}
        MessageBox MB_OK|MB_ICONSTOP "The installed Draftbound version could not be compared safely. This setup has stopped."
      ${EndIf}
    ${EndIf}
    SetErrorLevel 1
    Quit

    DraftboundCustomInitDone:
  !macroend

  !macro customInstallmode
    ${If} $DBInstallRoot == "HKLM"
      StrCpy $isForceMachineInstall "1"
      StrCpy $isForceCurrentInstall "0"
    ${ElseIf} $DBInstallRoot == "HKCU"
      StrCpy $isForceMachineInstall "0"
      StrCpy $isForceCurrentInstall "1"
    ${EndIf}
  !macroend

  !macro customPageAfterChangeDir
    !insertmacro MUI_PAGE_INIT
    Page custom DraftboundUpdatePageCreate DraftboundUpdatePageLeave

    Function DraftboundUpdatePageCreate
      !insertmacro MUI_PAGE_FUNCTION_CUSTOM PRE
      ${If} $DBInstallLocation == ""
        Abort
      ${EndIf}
      StrCpy $DBUpdateAccepted "0"
      !insertmacro DB_SET_PROCESS_ENV "DB_PROTECT" "0"
      StrCpy $INSTDIR "$DBInstallLocation"

      ${If} $LANGUAGE == ${DB_LANG_GERMAN}
        !insertmacro MUI_HEADER_TEXT "Draftbound aktualisieren" "Prüfe Version und Programmordner."
      ${Else}
        !insertmacro MUI_HEADER_TEXT "Update Draftbound" "Check the version and program folder."
      ${EndIf}

      nsDialogs::Create 1018
      Pop $DBUpdateDialog
      ${If} $DBUpdateDialog == error
        SetErrorLevel 1
        Quit
      ${EndIf}

      ${If} $LANGUAGE == ${DB_LANG_GERMAN}
        ${NSD_CreateLabel} 0u 0u 100% 20u "Version $DBInstalledBuildVersion wird auf ${DB_RELEASE_VERSION} aktualisiert."
        Pop $0
        ${NSD_CreateLabel} 0u 24u 100% 12u "&Programmordner (schreibgeschützt)"
        Pop $0
      ${Else}
        ${NSD_CreateLabel} 0u 0u 100% 20u "Version $DBInstalledBuildVersion will be updated to ${DB_RELEASE_VERSION}."
        Pop $0
        ${NSD_CreateLabel} 0u 24u 100% 12u "&Program folder (read-only)"
        Pop $0
      ${EndIf}
      ${NSD_CreateText} 0u 38u 100% 15u "$DBInstallLocation"
      Pop $0
      SendMessage $0 ${EM_SETREADONLY} 1 0
      ${If} $LANGUAGE == ${DB_LANG_GERMAN}
        ${NSD_CreateLabel} 0u 60u 100% 43u "Speichere deine Arbeit und schließe Draftbound.$\r$\n$\r$\nProjekte, Sicherungen und Einstellungen bleiben erhalten."
      ${Else}
        ${NSD_CreateLabel} 0u 60u 100% 43u "Save your work and close Draftbound.$\r$\n$\r$\nProjects, backups and settings are preserved."
      ${EndIf}
      Pop $0

      ${If} $DBProtectionRequired == "1"
        ${NSD_CreateLabel} 0u 105u 100% 34u "$(DBProtectHint)"
        Pop $0
      ${EndIf}

      # Existing installs proceed directly to installation from this page.
      # Keep the action concise and leave Cancel to the localized MUI resource.
      GetDlgItem $0 $HWNDPARENT 1
      SendMessage $0 ${WM_SETTEXT} 0 "STR:Update"

      !insertmacro MUI_PAGE_FUNCTION_CUSTOM SHOW
      nsDialogs::Show
    FunctionEnd

    Function DraftboundUpdatePageLeave
      ${If} $DBProtectionRequired == "1"
        MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(DBProtectConfirm)" IDYES DraftboundProtectApproved
        Abort
        DraftboundProtectApproved:
        !insertmacro DB_SET_PROCESS_ENV "DB_PROTECT" "1"
      ${EndIf}
      StrCpy $DBUpdateAccepted "1"
      StrCpy $INSTDIR "$DBInstallLocation"
      !insertmacro MUI_PAGE_FUNCTION_CUSTOM LEAVE
    FunctionEnd

  !macroend
!endif
