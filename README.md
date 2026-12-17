# Dayflow 1.2.4 WebView2

[Windows x64 安装包](https://github.com/LeoX1e/dayflow-calendar/releases/download/v1.2.4/Dayflow-1.2.4-WebView2-x64-Setup.exe) · [Windows ARM64 安装包](https://github.com/LeoX1e/dayflow-calendar/releases/download/v1.2.4/Dayflow-1.2.4-WebView2-arm64-Setup.exe) · [免安装版与校验文件](https://github.com/LeoX1e/dayflow-calendar/releases/tag/v1.2.4)

[macOS 1.0.1 下载与发布说明](https://github.com/LeoX1e/dayflow-calendar/releases/tag/V1.0.1)

## 构建

Windows 入口为 light/Host.cs，使用 WinForms 和 WebView2。light/Bridge.cs 负责本地 MCP，light/bridge.js 负责前端消息。安装和升级见 Windows 使用指南.md。

在 Apple Silicon Mac 上用 Node 22+、Python 3、zip、unzip 构建。运行 npm ci、npm test 和 npm run test:windows。创建与源码目录并列的 deps 目录，在其中准备以下工具，校验值见 light/dependencies.sha256。

- Microsoft .NET Runtime 9.0.10 osx-arm64 的 tar.gz 解压到 alt。
- NuGet Microsoft.Net.Compilers.Toolset 4.14.0、Microsoft.Web.WebView2 1.0.2903.40 分别解压到 microsoft.net.compilers.toolset.alt.dir 和 microsoft.web.webview2.alt.dir。
- NuGet Microsoft.NETFramework.ReferenceAssemblies.net48 1.0.3 和 Newtonsoft.Json 13.0.3 分别解压到 microsoft.netframework.referenceassemblies.net48 和 newtonsoft.json。
- electron-userland/electron-builder-binaries 的 nsis@2.0.4 发布文件 nsis-bundle-3.13.tar.gz 解压后使用 nsis-bundle/makensis。
- 使用同级旧版发布目录中的 1.2.3 Windows Portable ZIP 提取原 MCP 助手。若不存在，用 Go 1.23+ 从 windows/mcp 编译。

在干净目录运行 npm run build:windows 和 npm run verify:windows。输出位于源码的上一级目录。验证脚本对比安装程序和 ZIP 的内容，检查安装程序 CRC、原生 DLL 和助手架构。模拟测试不会访问真实日历、客户端配置或 API。
