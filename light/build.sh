#!/bin/bash
set -eu
d="$(cd ../deps && pwd)"
w="$d/microsoft.web.webview2.alt.dir"
ref="$d/microsoft.netframework.referenceassemblies.net48/build/.NETFramework/v4.8"
nsis="$d/nsis-bundle/makensis"
for arch in x64 arm64; do
 base="$(cd .. && pwd)/Dayflow-1.2.4-WebView2-$arch"
 out="$d/$arch/Dayflow"
 mkdir -p "$out/resources" "$out/web"
 cp -R dist/* "$out/web/"
 cp light/Dayflow.exe.config light/bridge.js "$w"/lib/net462/Microsoft.Web.WebView2.{Core,WinForms}.dll "$w/runtimes/win-$arch/native/WebView2Loader.dll" "$d/newtonsoft.json/lib/net45/Newtonsoft.Json.dll" "$out/"
 cp "$w/LICENSE.txt" "$out/WebView2-LICENSE.txt"
 cp "$w/NOTICE.txt" "$out/WebView2-NOTICE.txt"
 cp "$d/newtonsoft.json/LICENSE.md" "$out/JSON-LICENSE.md"
 if [ -f "../../Dayflow-1.2.3-Windows/Dayflow-1.2.3-Windows-$arch-Portable.zip" ]; then
 unzip -p ../../Dayflow-1.2.3-Windows/*-$arch-Portable.zip Dayflow/resources/DayflowMCP.exe > "$out/resources/DayflowMCP.exe"
 else
 (cd windows/mcp && GOOS=windows GOARCH=$([ "$arch" = x64 ] && echo amd64 || echo arm64) CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o "$out/resources/DayflowMCP.exe" .)
 fi
 platform=x64
 if [ "$arch" = arm64 ]; then platform=anycpu; fi
 DOTNET_ROLL_FORWARD=Major "$d/alt/dotnet" "$d/microsoft.net.compilers.toolset.alt.dir/tasks/netcore/bincore/csc.dll" -nologo -nostdlib -noconfig -target:winexe -platform:$platform -optimize+ -win32icon:light/Dayflow.ico -out:"$out/Dayflow.exe" -r:"$ref"/{mscorlib,System,System.Core,System.Windows.Forms,System.Drawing,System.Net.Http,System.Security,System.Xml,System.Runtime.Serialization}.dll -r:"$out"/{Newtonsoft.Json,Microsoft.Web.WebView2.Core,Microsoft.Web.WebView2.WinForms}.dll light/*.cs
 (cd "$d/$arch" && zip -q -r -FS -X "$base-Portable.zip" Dayflow)
 python3 light/list.py "$out" > "$d/uninstall.nsh"
 "$nsis" -V2 -INPUTCHARSET UTF8 -DARCH=$arch -DICON_FILE="$PWD/light/Dayflow.ico" -DOUT_FILE="$base-Setup.exe" -DVERSION=1.2.4 -DINPUT_DIR="$out" -DUNINSTALL_LIST="$d/uninstall.nsh" -DSIZE_KB="$(du -sk "$out"|cut -f1)" light/install.nsi
done
