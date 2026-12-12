; LetxCode Apps uninstall: take away every app's Start menu entry, desktop icon and saved data too,
; so nothing is left behind. Skipped when the uninstaller only runs as part of an update.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --cleanup'
  ${EndIf}
!macroend
