!ifndef DB_INSTALLER_RUNNING_INCLUDED
!define DB_INSTALLER_RUNNING_INCLUDED
!define /ifndef DB_LANG_GERMAN 1031
!include "LogicLib.nsh"

Var DBRunningResult
Var DBRunningOutput
Var DBRunningChoice

!macro DB_SET_PROCESS_ENV NAME VALUE
  System::Call 'kernel32::SetEnvironmentVariableW(w "${NAME}", w "${VALUE}") i.s'
  Pop $DBRunningResult
  ${If} $DBRunningResult == "0"
    ${IfNot} ${Silent}
      ${If} $LANGUAGE == ${DB_LANG_GERMAN}
        MessageBox MB_OK|MB_ICONSTOP "Die laufende App konnte nicht sicher geprüft werden. Dieses Setup wurde beendet."
      ${Else}
        MessageBox MB_OK|MB_ICONSTOP "The running app could not be checked safely. This setup has stopped."
      ${EndIf}
    ${EndIf}
    SetErrorLevel 1
    Quit
  ${EndIf}
!macroend

# Values enter PowerShell through this installer's private environment, never
# through interpolation into executable code (including quotes in paths).
!macro DB_CHECK_TARGET_PROCESS MODE
  !insertmacro DB_SET_PROCESS_ENV "DRAFTBOUND_SETUP_ACTION" "${MODE}"
  nsExec::ExecToStack /TIMEOUT=35000 `"$PowerShellPath" -NoLogo -NoProfile -NonInteractive -Command "& { try { $$ErrorActionPreference='Stop'; $$target=[IO.Path]::GetFullPath($$env:DRAFTBOUND_SETUP_TARGET); $$self=[int]$$env:DRAFTBOUND_SETUP_PID; function Find-Target { $$all=@(Get-CimInstance Win32_Process); if ($$all | Where-Object { $$_.ProcessId -ne $$self -and -not $$_.ExecutablePath -and [string]::Equals($$_.Name,[IO.Path]::GetFileName($$target),[StringComparison]::OrdinalIgnoreCase) }) { throw 'The application process path is not readable.' }; @($$all | Where-Object { $$_.ExecutablePath -and $$_.ProcessId -ne $$self -and [string]::Equals($$_.ExecutablePath,$$target,[StringComparison]::OrdinalIgnoreCase) }) }; $$targets=Find-Target; if ($$targets.Count -eq 0) { exit 0 }; if ($$env:DRAFTBOUND_SETUP_ACTION -eq 'detect') { exit 10 }; foreach ($$item in $$targets) { try { $$process=[Diagnostics.Process]::GetProcessById($$item.ProcessId); [void]$$process.CloseMainWindow(); $$process.Dispose() } catch [ArgumentException] {} }; $$deadline=[DateTime]::UtcNow.AddSeconds(20); do { Start-Sleep -Milliseconds 200; if ((Find-Target).Count -eq 0) { exit 0 } } while ([DateTime]::UtcNow -lt $$deadline); exit 10 } catch { Write-Output $$_.Exception.Message; exit 20 } }"`
  Pop $DBRunningResult
  Pop $DBRunningOutput
!macroend

# Override the default directory-prefix Stop-Process path in BOTH executables.
# Close only the installed app, never setup, siblings or another installation.
!macro customCheckAppRunning
  Push $0
  System::Call 'kernel32::GetCurrentProcessId() i.r0'
  !insertmacro DB_SET_PROCESS_ENV "DRAFTBOUND_SETUP_PID" "$0"
  !insertmacro DB_SET_PROCESS_ENV "DRAFTBOUND_SETUP_TARGET" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  Pop $0
  ${Do}
    !insertmacro DB_CHECK_TARGET_PROCESS "detect"
    ${If} $DBRunningResult == "0"
      ${ExitDo}
    ${ElseIf} $DBRunningResult == "10"
      ${IfNot} ${Silent}
        StrCpy $DBRunningChoice "ok"
        ${If} $LANGUAGE == ${DB_LANG_GERMAN}
          MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "Draftbound ist noch geöffnet. OK schließt diese Installation regulär. Ungespeicherte Änderungen und Sicherungen müssen abgeschlossen sein, bevor das Update fortgesetzt wird." /SD IDCANCEL IDOK +2
          StrCpy $DBRunningChoice "cancel"
        ${Else}
          MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "Draftbound is still open. OK closes this installation normally. Unsaved changes and backups must finish before the update continues." /SD IDCANCEL IDOK +2
          StrCpy $DBRunningChoice "cancel"
        ${EndIf}
        ${If} $DBRunningChoice == "cancel"
          SetErrorLevel 1
          Quit
        ${EndIf}
      ${EndIf}
      !insertmacro DB_CHECK_TARGET_PROCESS "close"
      ${If} $DBRunningResult == "0"
        ${ExitDo}
      ${EndIf}
    ${EndIf}

    # Query failure, refused close or slow backup: stop/retry, never force kill.
    DetailPrint "Draftbound close check: $DBRunningResult"
    ${If} ${Silent}
      SetErrorLevel 1
      Quit
    ${EndIf}
    StrCpy $DBRunningChoice "retry"
    ${If} $LANGUAGE == ${DB_LANG_GERMAN}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Draftbound ist noch geöffnet oder konnte nicht sicher geprüft werden. Bitte speichere deine Arbeit, schließe die App und warte auf das Ende der Sicherung. Wiederholen prüft erneut; Abbrechen beendet dieses Setup." /SD IDCANCEL IDRETRY +2
      StrCpy $DBRunningChoice "cancel"
    ${Else}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Draftbound is still open or could not be checked safely. Save your work, close the app and wait for its backup to finish. Retry checks again; Cancel stops this setup." /SD IDCANCEL IDRETRY +2
      StrCpy $DBRunningChoice "cancel"
    ${EndIf}
    ${If} $DBRunningChoice == "cancel"
      SetErrorLevel 1
      Quit
    ${EndIf}
  ${Loop}
!macroend
!endif
