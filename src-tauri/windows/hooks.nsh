; Glyx's steps in Tauri's NSIS installer (bundle.windows.nsis.installerHooks; docs/install.md).
; Glyx's exe does the work (src-tauri/src/installer.rs): the installer only says when.

; After the files are in: give back the Claude Code statusline that an uninstall took
; within the hour (the installer removes the old copy first when the user asks it to).
!macro NSIS_HOOK_POSTINSTALL
  ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --installed'
!macroend

; Before the files go, while the exe is still there: take Glyx's statusline out of Claude Code
; (one that runs this copy, however its path is written; a settings.json that does not read is
; left alone and noted in glyx.log) and the mini app shortcuts it put on the desktop (found by
; their glyx://app arguments and "(Glyx mini app)" description, whatever they are named), and
; with "Delete the application data" also its secrets and its default folder.
; Not on an update, which keeps everything.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    ; A Glyx still running would write its files again after they were deleted.
    !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    ${If} $DeleteAppDataCheckboxState = 1
      ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --uninstall --purge'
    ${Else}
      ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --uninstall'
    ${EndIf}
  ${EndIf}
!macroend
