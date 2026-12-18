; Shared by the two NSIS passes. The packed native structures below are x86,
; regardless of the architecture of the guard or the operating system.
!if ${NSIS_PTR_SIZE} != 4
  !error "Draftbound workspace requires the pinned 32-bit NSIS runtime"
!endif
!ifndef DB_WORKSPACE_LIMIT
  !define DB_WORKSPACE_LIMIT 139
!endif
!ifdef BUILD_UNINSTALLER
  !define DB_WORKSPACE_PREFIX "un."
!else
  !define DB_WORKSPACE_PREFIX ""
!endif

Var DBWorkspace
Var DBWorkspaceLeaf
Var DBTempPin
Var DBPluginPin
Var DBWorkspacePin

!macro DB_WORKSPACE_OPEN LEAF
  !if "${LEAF}" != "dbi"
    !if "${LEAF}" != "dbp"
      !if "${LEAF}" != "dbx"
        !error "Unknown Draftbound workspace"
      !endif
    !endif
  !endif
  StrCpy $DBWorkspaceLeaf "${LEAF}"
  Call ${DB_WORKSPACE_PREFIX}DBOpenWorkspace
!macroend

!macro DB_WORKSPACE_CLOSE
  Call ${DB_WORKSPACE_PREFIX}DBCloseWorkspace
!macroend

!macro DB_RELEASE_PIN PIN
  ${If} ${PIN} != ""
    System::Call 'kernel32::CloseHandle(p ${PIN})'
    StrCpy ${PIN} ""
  ${EndIf}
!macroend

Function ${DB_WORKSPACE_PREFIX}DBCloseWorkspace
  !insertmacro DB_RELEASE_PIN $DBWorkspacePin
  !insertmacro DB_RELEASE_PIN $DBPluginPin
  !insertmacro DB_RELEASE_PIN $DBTempPin
  StrCpy $DBWorkspace ""
FunctionEnd

; A normalized DOS path must identify the directory we actually pinned.
; FileAttributeTagInfo has two DWORDs. Reject the reparse bit on every handle.
!macro DB_CHECK_DIRECTORY PIN PATH
  System::Call 'kernel32::GetFileInformationByHandleEx(p ${PIN}, i 9, *l .r1, i 8) i.r0'
  StrCmp $0 1 0 done
  IntOp $1 $1 & 0x410
  IntCmp $1 0x10 0 done done
  StrCpy $1 "\\?\${PATH}"
  StrLen $2 $1
  System::Call 'kernel32::GetFinalPathNameByHandleW(p ${PIN}, w .r3, i 264, i 0) i.r0'
  IntCmp $0 $2 0 done done
  System::Call 'kernel32::CompareStringOrdinal(w r1, i -1, w r3, i -1, i 1) i.r0'
  StrCmp $0 2 0 done
!macroend

!macro DB_PIN_DIRECTORY PIN PATH
  ; LIST_DIRECTORY is necessary for the no-delete share to be effective.
  StrCpy $1 "${PATH}"
  System::Call 'kernel32::CreateFileW(w r1, i 0x81, i 3, p 0, i 3, i 0x02200000, p 0) p.r0'
  StrCmp $0 -1 done
  StrCmp $0 0 done
  StrCpy ${PIN} $0
  !insertmacro DB_CHECK_DIRECTORY ${PIN} "${PATH}"
!macroend

Function ${DB_WORKSPACE_PREFIX}DBOpenWorkspace
  System::Store "s"
  StrCpy $DBGuardStatus 23
  StrCpy $6 0 ; process token
  StrCpy $7 0 ; SID string (LocalAlloc)
  StrCpy $8 0 ; requested descriptor (LocalAlloc)
  StrCpy $R0 0 ; scratch for TOKEN_USER, IO_STATUS_BLOCK and actual descriptor
  StrCpy $R1 0 ; UTF-16 name
  StrCpy $R2 0 ; UNICODE_STRING
  StrCpy $R3 0 ; OBJECT_ATTRIBUTES

  ; Leave room for the direct child, guard and longest embedded payload path.
  StrLen $0 "$PLUGINSDIR"
  IntCmpU $0 ${DB_WORKSPACE_LIMIT} 0 0 done
  StrLen $0 "$TEMP"
  IntCmpU $0 ${DB_WORKSPACE_LIMIT} 0 0 done
  StrCpy $1 "$TEMP" 2 1
  StrCmp $1 ":\" 0 done
  StrCpy $1 "$TEMP" 3
  System::Call 'kernel32::GetDriveTypeW(w r1) i.r0'
  StrCmp $0 3 +2
  StrCmp $0 2 0 done
  StrCpy $1 "$PLUGINSDIR\.."
  System::Call 'kernel32::GetFullPathNameW(w r1, i 260, w .r2, p 0) i.r0'
  StrCmp $0 0 done
  StrCmp $2 "$TEMP" 0 done

  !insertmacro DB_PIN_DIRECTORY $DBTempPin "$TEMP"
  !insertmacro DB_PIN_DIRECTORY $DBPluginPin "$PLUGINSDIR"
  System::Call 'kernel32::GetVolumeInformationByHandleW(p $DBPluginPin, p 0, i 0, p 0, p 0, *i .r1, p 0, i 0) i.r0'
  StrCmp $0 1 0 done
  IntOp $1 $1 & 8 ; FILE_PERSISTENT_ACLS
  StrCmp $1 8 0 done

  System::Alloc 1024
  Pop $R0
  StrCmp $R0 0 done
  System::Call 'advapi32::OpenProcessToken(p -1, i 8, *p .r6) i.r0'
  StrCmp $0 1 0 done
  System::Call 'advapi32::GetTokenInformation(p r6, i 1, p R0, i 1024, *i .r1) i.r0'
  StrCmp $0 1 0 done
  System::Call '*$R0(p .r1)'
  System::Call 'advapi32::ConvertSidToStringSidW(p r1, *p .r7) i.r0'
  StrCmp $0 1 0 done
  System::Call 'kernel32::lstrcpynW(w .r1, p r7, i 184) p.r0'
  StrCmp $0 0 done
  StrCpy $2 "O:$1D:P(A;OICI;FA;;;$1)(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)"
  System::Call 'advapi32::ConvertStringSecurityDescriptorToSecurityDescriptorW(w r2, i 1, *p .r8, p 0) i.r0'
  StrCmp $0 1 0 done

  ; Three UTF-16 characters in stable storage. OBJ_DONT_REPARSE |
  ; OBJ_CASE_INSENSITIVE. Never open or change a pre-existing directory.
  System::Call '*(&w4 "$DBWorkspaceLeaf") p.R1'
  StrCmp $R1 0 done
  System::Call '*(&i2 6, &i2 8, p R1) p.R2'
  StrCmp $R2 0 done
  System::Call '*(i 24, p $DBPluginPin, p R2, i 0x1040, p r8, p 0) p.R3'
  StrCmp $R3 0 done
  ; FILE_CREATE with FILE_DIRECTORY_FILE, FILE_SYNCHRONOUS_IO_NONALERT
  ; and FILE_OPEN_REPARSE_POINT. Include SYNCHRONIZE with READ_CONTROL.
  System::Call 'ntdll::NtCreateFile(*p .r1, i 0x120081, p R3, p R0, p 0, i 0, i 3, i 2, i 0x200021, p 0, i 0) i.r0'
  StrCmp $0 0 0 done
  StrCpy $DBWorkspacePin $1
  System::Call '*$R0(i, i .r1)'
  StrCmp $1 2 0 done ; FILE_CREATED
  StrCpy $DBWorkspace "$PLUGINSDIR\$DBWorkspaceLeaf"
  !insertmacro DB_CHECK_DIRECTORY $DBWorkspacePin "$DBWorkspace"

  ; Check the stored descriptor by handle before extraction. Match the owner,
  ; protected bit and exact ACE bytes of AccessPolicy.PrivateAcl.
  System::Call 'ntdll::NtQuerySecurityObject(p $DBWorkspacePin, i 5, p R0, i 1024, *i .r1) i.r0'
  StrCmp $0 0 0 done
  System::Call 'advapi32::GetSecurityDescriptorControl(p R0, *i .r1, *i .r2) i.r0'
  StrCmp $0 1 0 done
  IntOp $1 $1 & 0x1000
  IntCmp $1 0x1000 0 done done
  System::Call 'advapi32::GetSecurityDescriptorOwner(p R0, *p .r1, *i .r3) i.r0'
  StrCmp $0 1 0 done
  StrCmp $1 0 done
  System::Call 'advapi32::GetSecurityDescriptorOwner(p r8, *p .r2, *i .r3) i.r0'
  StrCmp $0 1 0 done
  System::Call 'advapi32::EqualSid(p r1, p r2) i.r0'
  StrCmp $0 1 0 done
  System::Call 'advapi32::GetSecurityDescriptorDacl(p R0, *i .r3, *p .r1, *i .r4) i.r0'
  StrCmp $0 1 0 done
  StrCmp $3 1 0 done
  StrCmp $1 0 done
  System::Call 'advapi32::GetSecurityDescriptorDacl(p r8, *i .r3, *p .r2, *i .r4) i.r0'
  StrCmp $0 1 0 done
  System::Call '*$1(&i2, &i2 .r3)'
  System::Call '*$2(&i2, &i2 .r4)'
  IntCmp $3 $4 0 done done
  System::Call 'ntdll::RtlCompareMemory(p r1, p r2, i r4) p.r0'
  IntCmp $0 $4 0 done done
  StrCpy $DBGuardStatus 0

done:
  System::Free $R3
  System::Free $R2
  System::Free $R1
  System::Free $R0
  System::Call 'kernel32::LocalFree(p r8)'
  System::Call 'kernel32::LocalFree(p r7)'
  StrCmp $6 0 +2
  System::Call 'kernel32::CloseHandle(p r6)'
  StrCmp $DBGuardStatus 0 +2
  !insertmacro DB_WORKSPACE_CLOSE
  System::Store "l"
FunctionEnd
