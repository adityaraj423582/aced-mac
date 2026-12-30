; Uninstalling leaves keys, profile and notes in place unless the user says otherwise.
; Never asked during an update, which runs the old uninstaller, or a silent uninstall.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ${ifNot} ${Silent}
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete your Aced keys, profile and meeting notes from this computer?" IDNO keepData
        SetShellVarContext current
        RMDir /r "$APPDATA\Aced Product"
      keepData:
    ${endIf}
  ${endIf}
!macroend
