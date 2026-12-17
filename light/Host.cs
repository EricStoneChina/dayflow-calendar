using System;
using System.IO;
using System.Diagnostics;
using System.Drawing;
using System.Text;
using System.Text.RegularExpressions;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
[assembly:System.Reflection.AssemblyVersion("1.2.4.0")]
partial class Host:Form {
 const string Page="https://dayflow.local/index.html";
 static readonly string Root=AppDomain.CurrentDomain.BaseDirectory,
 Local=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Dayflow"),
 Home=Path.Combine(Local,"Light"), Key=Path.Combine(Home,"key.bin");
 readonly WebView2 view=new WebView2{Dock=DockStyle.Fill,AllowExternalDrop=false};
 readonly NotifyIcon tray=new NotifyIcon{Text="Dayflow"};
 readonly Timer timer=new Timer{Interval=1000};
 JArray alarms=new JArray();
 JObject last;
 bool quit,ready;
 string Flag(string id)=>Path.Combine(Home,id);
 bool Has(string id)=>File.Exists(Flag(id));
 void Set(string id,bool on){if(on)File.WriteAllText(Flag(id),"1");else File.Delete(Flag(id));}
 static long Now=>DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
 [STAThread] static void Main(){
   using(var mutex=new System.Threading.Mutex(true,@"Local\DayflowLight124",out bool first)){
    if(!first){MessageBox.Show("Dayflow 已在运行，请从任务栏或托盘打开。");return;}
    Application.EnableVisualStyles();
    Application.SetCompatibleTextRenderingDefault(false);
    try{Directory.CreateDirectory(Home);Application.Run(new Host());}
    catch(Exception e){MessageBox.Show(e.Message,"Dayflow");}
   }
 }
 void Restore(){Show();if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;Activate();}
 Host(){
   Text="";Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
   StartPosition=FormStartPosition.CenterScreen;Size=new Size(1240,810);MinimumSize=new Size(820,540);
   Controls.Add(view);tray.Icon=Icon;
   tray.ContextMenu=new ContextMenu();
   tray.ContextMenu.MenuItems.Add("打开 Dayflow",(s,e)=>Restore());
   tray.ContextMenu.MenuItems.Add("退出",(s,e)=>{quit=true;Close();});
   tray.DoubleClick+=(s,e)=>Restore();
   tray.BalloonTipClicked+=(s,e)=>{Restore();if(last!=null){last["action"]="open";Send(new{type="notification",value=last});}};
   timer.Tick+=(s,e)=>TickAlarms();
   FormClosing+=(s,e)=>{if(!quit&&tray.Visible&&e.CloseReason==CloseReason.UserClosing){e.Cancel=true;Hide();}};
   FormClosed+=(s,e)=>{timer.Stop();tray.Dispose();StopBridge();};
   Shown+=async(s,e)=>{
    try{
     var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Home,"Profile"));
     await view.EnsureCoreWebView2Async(env);
     var core=view.CoreWebView2;
     core.Settings.AreDevToolsEnabled=false;core.Settings.AreHostObjectsAllowed=false;
     core.Settings.AreDefaultContextMenusEnabled=false;
     core.SetVirtualHostNameToFolderMapping("dayflow.local",Path.Combine(Root,"web"),CoreWebView2HostResourceAccessKind.Deny);
     core.NavigationStarting+=(a,b)=>{if(b.Uri!=Page){b.Cancel=true;External(b.Uri);}};
     core.NewWindowRequested+=(a,b)=>{b.Handled=true;External(b.Uri);};
     core.PermissionRequested+=(a,b)=>b.State=CoreWebView2PermissionState.Deny;
     core.WebMessageReceived+=Receive;
     await core.AddScriptToExecuteOnDocumentCreatedAsync(File.ReadAllText(Path.Combine(Root,"bridge.js")));
     core.Navigate(Page);
    }catch(WebView2RuntimeNotFoundException){
     if(MessageBox.Show("缺少 Microsoft Edge WebView2。打开微软官方下载页？安装 Evergreen Runtime 后请重新启动 Dayflow。","Dayflow",MessageBoxButtons.YesNo)==DialogResult.Yes)Process.Start("https://developer.microsoft.com/microsoft-edge/webview2/");
     Close();
    }catch(Exception ex){MessageBox.Show(ex.Message,"Dayflow 启动失败");Close();}
   };
 }
 void External(string url){
   if(new[]{"https://platform.openai.com/api-keys","https://chatgpt.com/","https://chatgpt.com/download/"}.Contains(url))Process.Start(url);
 }
 void Send(object msg){if(!IsDisposed&&view.CoreWebView2?.Source==Page)view.CoreWebView2.PostWebMessageAsJson(JsonConvert.SerializeObject(msg));}
 async void Receive(object sender,CoreWebView2WebMessageReceivedEventArgs e){
  if(e.Source!=Page)return;
  var json=e.WebMessageAsJson;
  await Task.Yield();
  try{
   var m=JObject.Parse(json);
   if((string)m["type"]=="reply"){Reply(m);return;}
   object value;
   try{value=await Run((string)m["type"],m["payload"] as JObject??new JObject());}
   catch{value=new{error="操作失败，请检查网络、文件权限和接入设置。",enabled=active};}
   Send(new{id=m["id"],value});
  }catch(Exception ex){Debug.WriteLine(ex.GetType().Name);}
 }
 void TickAlarms(){
   foreach(var a in alarms.OfType<JObject>().ToArray()){
    long delay=Now-(long)a["fireAt"];if(delay<0)continue;
    a.Remove();if(delay>300000)continue;
    last=a;tray.ShowBalloonTip(6000,(string)a["title"]??"Dayflow",(string)a["body"]??"日程提醒",ToolTipIcon.Info);
   }
 }
 async Task<object> Run(string op,JObject p){
  switch(op){
   case "app.ready":
    if(!ready){
     ready=true;tray.Visible=Has("notify");timer.Start();
     if(Has("access"))StartBridge();
     foreach(var arg in Environment.GetCommandLineArgs()){
      var match=Regex.Match(arg,@"^dayflow://app/index\.html\?import=([A-Za-z0-9_-]{1,32000})$");
      if(match.Success)Send(new{type="import",value=match.Groups[1].Value});
     }
    }
    return new{ok=true};
   case "window.theme":return new{};
   case "clipboard.copy":Clipboard.SetText((string)p["text"]);return new{copied=true};
   case "files.save":
    string name=(string)p["filename"];
    if(!Regex.IsMatch(name,@"^[^\\/:*?""<>|\x00-\x1f]{1,100}\.(json|ics)$",RegexOptions.IgnoreCase))throw new IOException();
    string ext=Path.GetExtension(name);
    using(var d=new SaveFileDialog{FileName=name,Filter="Dayflow|*"+ext,DefaultExt=ext.Substring(1)}){
     if(d.ShowDialog(this)!=DialogResult.OK)return new{saved=false};
     if(!d.FileName.EndsWith(ext,StringComparison.OrdinalIgnoreCase))throw new IOException();
     File.WriteAllBytes(d.FileName,Convert.FromBase64String((string)p["base64"]));return new{saved=true};
    }
   case "notifications.requestPermission":Set("notify",true);tray.Visible=true;goto case "notifications.getPermission";
   case "notifications.disable":Set("notify",false);tray.Visible=false;alarms.Clear();goto case "notifications.getPermission";
   case "notifications.getPermission":return new{permission=Has("notify")?"granted":"default"};
   case "notifications.reconcile":
    if(Has("notify")&&p["items"] is JArray items){TickAlarms();alarms=new JArray(items.OfType<JObject>().Where(a=>(long?)a["fireAt"]>Now).Take(48));}
    return new{status="scheduled"};
   case "notifications.test":
    if(!tray.Visible)return new{status="disabled"};
    last=null;tray.ShowBalloonTip(5000,"Dayflow","测试提醒",ToolTipIcon.Info);return new{status="scheduled"};
   case "notifications.openSettings":Process.Start("ms-settings:notifications");return new{status="opened"};
   case "calendar.setAccess":
    bool enabled=(bool)p["enabled"];
    if(enabled)StartBridge();else StopBridge();
    Set("access",enabled);return new{enabled=active};
   case "mcp.status":case "mcp.connect":case "mcp.test":return await Mcp(op);
   case "planner.configure":
    string key=((string)p["key"]).Trim();
    if(!Regex.IsMatch(key,@"^sk-[!-~]{12,509}$"))return new{error="请输入完整的 OpenAI API 密钥。"};
    File.WriteAllBytes(Key,ProtectedData.Protect(Encoding.UTF8.GetBytes(key),null,DataProtectionScope.CurrentUser));goto case "planner.status";
   case "planner.forget":File.Delete(Key);goto case "planner.status";
   case "planner.status":return new{configured=File.Exists(Key)};
   case "planner.generate":
    using(var client=new HttpClient(new HttpClientHandler{AllowAutoRedirect=false})){
     client.Timeout=TimeSpan.FromSeconds(80);
     client.DefaultRequestHeaders.Authorization=new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer",Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(Key),null,DataProtectionScope.CurrentUser)));
     var response=await client.PostAsync("https://api.openai.com/v1/responses",new StringContent(p["body"].ToString(Formatting.None),Encoding.UTF8,"application/json"));
     if(!response.IsSuccessStatusCode)return new{error="OpenAI 请求失败 HTTP "+(int)response.StatusCode};
     return new{response=JObject.Parse(await response.Content.ReadAsStringAsync())};
    }
   default:throw new InvalidOperationException();
  }
 }
}
