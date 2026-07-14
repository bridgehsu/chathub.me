; 覆盖安装：替换 electron-builder 默认的「检测/关闭应用」逻辑。
; 默认在 PowerShell 可用时会按 $INSTDIR 前缀扫进程；杀不掉就弹
; 「HX Translator 无法关闭…」——即便任务管理器已无进程也可能误报（权限/僵尸/检测失败）。
; 这里强制结束本应用进程后直接继续，允许覆盖安装，无需先手动卸载。

!macro customCheckAppRunning
  DetailPrint "Closing HX Translator processes for overwrite install..."

  ; 主程序（含同名 Helper）
  nsExec::ExecToLog 'cmd /c taskkill /F /IM "HX Translator.exe" /T >nul 2>&1'
  Pop $0

  ; 部分旧构建/辅助进程命名
  nsExec::ExecToLog 'cmd /c taskkill /F /IM "HX-Translator.exe" /T >nul 2>&1'
  Pop $0

  ; 再按安装目录结束仍占用文件的进程（失败忽略）
  ; NSIS 中 $$ 才是字面 $，否则 $_.ProcessId 会被当成未知变量并因 warning treated as error 失败
  nsExec::ExecToLog 'cmd /c powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Get-CimInstance Win32_Process | Where-Object { $$_.Path -and $$_.Path.StartsWith(''$INSTDIR'', ''CurrentCultureIgnoreCase'') } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue } } catch {}"'
  Pop $0

  Sleep 1500
  ; 故意不弹 MessageBox / Abort：允许覆盖安装继续
!macroend
