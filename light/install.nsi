Unicode true
RequestExecutionLevel user
ManifestDPIAware true
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\DayflowLight"
!define PROTOCOL "Software\Classes\dayflow"
!define MUI_ICON "${ICON_FILE}"
!define MUI_UNICON "${ICON_FILE}"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "安装 Dayflow ${VERSION}（${ARCH}）"
!define MUI_WELCOMEPAGE_TEXT "安装程序将为当前用户安装 Dayflow，添加桌面和开始菜单快捷方式。$\r$\n$\r$\n升级前请退出 Dayflow。如果开启了后台提醒，请从系统托盘退出。$\r$\n$\r$\n日历保存在这台电脑上。轻量版使用独立数据目录。请先在旧版「设置与数据」导出 JSON 备份，再在新版恢复。需要 Microsoft Edge WebView2。"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Dayflow.exe"
!define MUI_FINISHPAGE_RUN_TEXT "打开 Dayflow"
!define MUI_UNCONFIRMPAGE_TEXT_TOP "将删除 Dayflow 程序和快捷方式，保留本地日历、偏好设置和接入配置。需要清除密钥或解除绑定时，请先在应用和相应客户端中操作。"
Name "Dayflow"
Caption "Dayflow ${VERSION} 安装程序"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\DayflowLight"
ShowInstDetails nevershow
ShowUninstDetails nevershow
SetCompressor /FINAL zlib
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Dayflow"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "Dayflow Installer (${ARCH})"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Dayflow"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
  !if "${ARCH}" == "arm64"
    ${IfNot} ${IsNativeARM64}
      MessageBox MB_OK|MB_ICONSTOP "这台电脑需要 x64 版本，请下载标有 x64 的安装程序。"
      Abort
    ${EndIf}
  !else
    ${If} ${IsNativeARM64}
      MessageBox MB_OK|MB_ICONSTOP "请使用 ARM64 安装程序。"
      Abort
    ${EndIf}
    ${IfNot} ${RunningX64}
      MessageBox MB_OK|MB_ICONSTOP "此版本针对 64 位 Intel 和 AMD 处理器。ARM 电脑请使用 ARM64 安装程序。"
      Abort
    ${EndIf}
  !endif
FunctionEnd

!macro CheckUnlocked File
  ${If} ${FileExists} "$INSTDIR\${File}"
    ClearErrors
    FileOpen $0 "$INSTDIR\${File}" a
    ${If} ${Errors}
      MessageBox MB_OK|MB_ICONSTOP "程序文件仍在使用中。请从系统托盘退出 Dayflow 和使用 MCP 的客户端后重试。"
      Abort
    ${EndIf}
    FileClose $0
  ${EndIf}
!macroend
Section "Dayflow"
  SetShellVarContext current
  !insertmacro CheckUnlocked "Dayflow.exe"
  !insertmacro CheckUnlocked "resources\DayflowMCP.exe"
  SetOutPath "$INSTDIR"
  !ifdef NSIS_WIN32_MAKENSIS
    File /r "${INPUT_DIR}\*"
  !else
    File /r "${INPUT_DIR}/*"
  !endif
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Dayflow 轻量版.lnk" "$INSTDIR\Dayflow.exe" "" "$INSTDIR\Dayflow.exe" 0
  CreateShortcut "$DESKTOP\Dayflow 轻量版.lnk" "$INSTDIR\Dayflow.exe" "" "$INSTDIR\Dayflow.exe" 0
  WriteRegStr HKCU "${REGKEY}" "DisplayName" "Dayflow 轻量版"
  WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${REGKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${REGKEY}" "DisplayIcon" "$INSTDIR\Dayflow.exe"
  WriteRegStr HKCU "${REGKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${REGKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${REGKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${REGKEY}" "EstimatedSize" ${SIZE_KB}
  ReadRegStr $1 HKCU "${PROTOCOL}\shell\open\command" ""
  ${If} $1 == ""
    WriteRegStr HKCU "${PROTOCOL}" "" "URL:Dayflow"
    WriteRegStr HKCU "${PROTOCOL}" "URL Protocol" ""
    WriteRegStr HKCU "${PROTOCOL}\shell\open\command" "" '"$INSTDIR\Dayflow.exe" -- "%1"'
  ${EndIf}
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  ReadRegStr $1 HKCU "${REGKEY}" "InstallLocation"
  ${If} $1 != "$INSTDIR"
    MessageBox MB_OK|MB_ICONSTOP "未找到匹配的安装位置，请从 Windows 设置中卸载 Dayflow。"
    Abort
  ${EndIf}
  !insertmacro CheckUnlocked "Dayflow.exe"
  !insertmacro CheckUnlocked "resources\DayflowMCP.exe"
  Delete "$SMPROGRAMS\Dayflow 轻量版.lnk"
  Delete "$DESKTOP\Dayflow 轻量版.lnk"
  ReadRegStr $1 HKCU "${PROTOCOL}\shell\open\command" ""
  ${If} $1 == '"$INSTDIR\Dayflow.exe" -- "%1"'
    DeleteRegKey HKCU "${PROTOCOL}"
  ${EndIf}
  DeleteRegKey HKCU "${REGKEY}"
  !include "${UNINSTALL_LIST}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
