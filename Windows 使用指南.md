# Dayflow 1.2.4 Windows 轻量版

Intel 或 AMD 64 位电脑选 x64。Windows 11 ARM 电脑选 arm64。双击 Setup.exe 安装，或完整解压 Portable.zip 后打开 Dayflow.exe。安装程序未签名。请核对来源和 SHA256SUMS.txt。

需要 Microsoft Edge WebView2 Evergreen Runtime 和 .NET Framework 4.8（ARM64 需要 4.8.1）。缺少 WebView2 时，请从 https://developer.microsoft.com/microsoft-edge/webview2/ 下载对应的 Evergreen Runtime。首次补装运行时需要额外下载。

## 迁移

1. 在旧版「设置与数据」导出全部数据 JSON 备份，并从托盘退出旧版。
2. 打开轻量版，在「设置与数据」恢复 JSON。恢复前如有新数据，请先另行备份。核对日程、标签和提醒后再决定是否卸载旧版。
3. 轻量版程序装在 %LOCALAPPDATA%\Programs\DayflowLight。安装版和免安装版共用 %LOCALAPPDATA%\Dayflow\Light，卸载保留数据。不要同时运行新旧版。
4. 重新启用提醒。关闭窗口后启用提醒的应用留在托盘，完全退出时不再提醒。GPT 排程密钥需要重新填写。

## MCP

在应用中打开 MCP 接入，确认后连接，再检查连接。若客户端仍指向旧版，请在客户端 MCP 设置中把 dayflow 命令改为新版安装目录下的 resources\DayflowMCP.exe，参数为 --stdio，保留 LOCALAPPDATA 环境变量。重开客户端，再回应用测试。免安装版请先固定解压位置。原配置不会自动覆盖。

本次在 Mac 上交叉编译并核对安装包内容。Windows 真机启动、WebView2、通知、GPT 和 MCP 仍待实测。
