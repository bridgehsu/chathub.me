; Mac 交叉编译 Windows NSIS 时，WriteUninstaller 生成的卸载器 CRC 常损坏，
; 运行「Uninstall HX Translator.exe」会报：
;   NSIS Error — Installer integrity check has failed
; （见 electron-builder#4875）。关闭校验以兼容 Mac 出包；正式包仍建议在 Windows 上打。
CRCCheck off

; Windows 覆盖安装说明：
; - 默认会检测并关闭应用；杀不掉则弹「无法关闭」。
; - 随后静默跑旧版卸载器；旧包若无本脚本，会再次弹同一对话框。
; - assisted + UAC 提权后，内层安装进程会跳过 CHECK_APP_RUNNING，
;   因此必须在 customInit（内外层都会执行）里杀进程；
;   并在「即将真正安装」时跳过旧卸载器。
;
; 安装路径固定为 C:\Program Files\HX Translator（与 Monitor 全局白名单一致）。

!define HX_FIXED_INSTALL_DIR "C:\Program Files\HX Translator"

!macro preInit
  SetRegView 64
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "${HX_FIXED_INSTALL_DIR}"
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "${HX_FIXED_INSTALL_DIR}"
  SetRegView 32
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "${HX_FIXED_INSTALL_DIR}"
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "${HX_FIXED_INSTALL_DIR}"
!macroend

!macro hxKillAppProcesses
  DetailPrint "Closing HX Translator processes for overwrite install..."

  nsExec::ExecToLog 'cmd /c taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" /T >nul 2>&1'
  Pop $0
  nsExec::ExecToLog 'cmd /c taskkill /F /IM "HX Translator.exe" /T >nul 2>&1'
  Pop $0
  nsExec::ExecToLog 'cmd /c taskkill /F /IM "HX-Translator.exe" /T >nul 2>&1'
  Pop $0

  ; 按安装目录扫残留；NSIS 中 $$ 才是字面 $
  nsExec::ExecToLog 'cmd /c powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Get-CimInstance Win32_Process | Where-Object { $$_.Path -and $$_.Path.StartsWith(''$INSTDIR'', ''CurrentCultureIgnoreCase'') } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue } } catch {}"'
  Pop $0

  Sleep 1200

  nsExec::ExecToLog 'cmd /c taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" /T >nul 2>&1'
  Pop $0
  nsExec::ExecToLog 'cmd /c taskkill /F /IM "HX Translator.exe" /T >nul 2>&1'
  Pop $0
  Sleep 800
!macroend

; 去掉 UninstallString，使 uninstallOldVersion 直接跳过旧卸载器
; （旧卸载器自带「无法关闭」对话框，会挡住覆盖安装）。
!macro hxSkipOldUninstaller
  DetailPrint "Skip old uninstaller; overwrite install in place..."
  ClearErrors
  DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
  DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "QuietUninstallString"
  DeleteRegValue HKCU "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
  DeleteRegValue HKCU "${UNINSTALL_REGISTRY_KEY}" "QuietUninstallString"
  DeleteRegValue HKLM "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
  DeleteRegValue HKLM "${UNINSTALL_REGISTRY_KEY}" "QuietUninstallString"
  !ifdef UNINSTALL_REGISTRY_KEY_2
    DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" "UninstallString"
    DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" "QuietUninstallString"
    DeleteRegValue HKCU "${UNINSTALL_REGISTRY_KEY_2}" "UninstallString"
    DeleteRegValue HKCU "${UNINSTALL_REGISTRY_KEY_2}" "QuietUninstallString"
    DeleteRegValue HKLM "${UNINSTALL_REGISTRY_KEY_2}" "UninstallString"
    DeleteRegValue HKLM "${UNINSTALL_REGISTRY_KEY_2}" "QuietUninstallString"
  !endif
  ClearErrors
!macroend

!macro customInit
  !insertmacro hxKillAppProcesses
  ; 提权后的内层进程会跳过 CHECK_APP_RUNNING，在这里跳过旧卸载器
  ${If} ${UAC_IsInnerInstance}
  ${AndIf} ${UAC_IsAdmin}
    !insertmacro hxSkipOldUninstaller
  ${EndIf}
!macroend

!macro customCheckAppRunning
  !insertmacro hxKillAppProcesses
  !insertmacro hxSkipOldUninstaller
!macroend

!macro customUnInstallCheck
  DetailPrint "Overwrite install: ignore previous uninstall errors"
  ClearErrors
  StrCpy $R0 0
!macroend

!macro customUnInstallCheckCurrentUser
  DetailPrint "Overwrite install: ignore previous uninstall errors (current user)"
  ClearErrors
  StrCpy $R0 0
!macroend
