# Intentionally override electron-builder's default build/installer.nsh.
# The laboratory setup never registers or removes the production URL protocol.
!macro customInstall
  FileOpen $0 "$INSTDIR\f3-marker.txt" w
  FileWrite $0 "HSL F3 QA 9d287"
  FileClose $0
!macroend
