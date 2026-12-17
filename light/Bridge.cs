using System;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.RegularExpressions;
using System.Linq;
using System.Diagnostics;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
partial class Host {
 // Partial class field initialization order depends on the compiler input order.
 static string Helper => Path.Combine(Root,"resources","DayflowMCP.exe");
 static string Session => Path.Combine(Local,"bridge.json");
 static readonly Encoding Utf=new UTF8Encoding(false,true);
 string channel,secret,request;
 NamedPipeServerStream server;
 TaskCompletionSource<JObject> pending;
 bool active=>channel!=null;
 static string RandomId()=>Guid.NewGuid().ToString("N")+Guid.NewGuid().ToString("N");
 void StopBridge(){
  var previous=channel;channel=null;
  server?.Dispose();pending?.TrySetCanceled();
  try{if(previous!=null&&File.Exists(Session)&&(string)JObject.Parse(File.ReadAllText(Session))["channel"]==previous)File.Delete(Session);}catch(IOException){}
 }
 void StartBridge(){
  if(active)return;
  channel=RandomId();secret=RandomId();
  try{
   var tmp=Session+channel;
   File.WriteAllText(tmp,JsonConvert.SerializeObject(new{channel,secret}),Utf);
   if(File.Exists(Session))File.Replace(tmp,Session,null);else File.Move(tmp,Session);
   _=Listen(channel);
  }catch{StopBridge();throw;}
 }
 void Reply(JObject m){
  if(active&&request==(string)m["id"]&&m["reply"] is JObject data)pending?.TrySetResult(data);
 }
 async Task Listen(string id){
  while(channel==id){
   try{
    using(var pipe=new NamedPipeServerStream("dayflow-"+id,PipeDirection.InOut,1,PipeTransmissionMode.Byte,PipeOptions.Asynchronous)){
     server=pipe;
     await pipe.WaitForConnectionAsync();
     var buf=new byte[32770];int count=0;
     using(var timeout=new System.Threading.Timer(_=>pipe.Dispose(),null,5500,-1)){
      while(count<buf.Length){
       int n=await pipe.ReadAsync(buf,count,buf.Length-count);
       if(n==0)throw new IOException();
       count+=n;if(buf[count-1]==10)break;
      }
      var input=JObject.Parse(Utf.GetString(buf,0,count));
      if(channel!=id||(string)input["secret"]!=secret||!(input["command"] is JObject cmd)||
         !new[]{"get_calendar_context","list_events","create_event","update_event"}.Contains((string)cmd["name"]))continue;
      request=RandomId();
      var wait=pending=new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
      Send(new{type="calendar",id=request,command=cmd,deadline=Now+3500});
      if(await Task.WhenAny(wait.Task,Task.Delay(3800))!=wait.Task||channel!=id)continue;
      var bytes=Utf.GetBytes((await wait.Task).ToString(Formatting.None)+"\n");
      await pipe.WriteAsync(bytes,0,bytes.Length);
     }
    }
   }catch(Exception){await Task.Delay(150);}
  }
 }
 string Registration(bool bind){
  string dir=Environment.GetEnvironmentVariable("CODEX_HOME");
  if(string.IsNullOrWhiteSpace(dir))dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".codex");
  if(!Path.IsPathRooted(dir))return "error";
  var file=Path.Combine(dir,"config.toml");
  var command="command = "+JsonConvert.SerializeObject(Helper);
  var addition="\r\n[mcp_servers.dayflow]\r\n"+command+"\r\nargs = [\"--stdio\"]\r\nenv_vars = [\"LOCALAPPDATA\"]\r\n";
  if(!File.Exists(file)&&!bind)return "missing";
  if(bind)Directory.CreateDirectory(dir);
  using(var f=new FileStream(file,bind?FileMode.OpenOrCreate:FileMode.Open,bind?FileAccess.ReadWrite:FileAccess.Read,FileShare.Read)){
   if(f.Length>4194304)return "error";
   string text;
   using(var reader=new StreamReader(f,Utf,true,1024,true))text=reader.ReadToEnd();
   var match=Regex.Match(text,@"(?m)^\s*\[mcp_servers\.dayflow\][ \t]*\r?$");
   if(match.Success){
    var section=Regex.Split(text.Substring(match.Index+match.Length),@"(?m)^[ \t]*\[")[0];
    if(Regex.IsMatch(section,@"(?m)^\s*enabled\s*=\s*false"))return "disabled";
    return section.Split('\n').Select(x=>x.Trim()).Contains(command)&&section.Contains("args = [\"--stdio\"]")?"bound":"conflict";
   }
   if(Regex.IsMatch(text,@"(?im)^[^#\r\n]*dayflow|^\s*mcp_servers\s*=|""""""|'''"))return "conflict";
   if(!bind)return "missing";
   var data=Utf.GetBytes(addition);long size=f.Length;
   try{f.Position=size;f.Write(data,0,data.Length);f.Flush(true);}catch{f.SetLength(size);throw;}
   return "bound";
  }
 }
 async Task<bool> Probe(){
  using(var proc=new Process{StartInfo=new ProcessStartInfo(Helper,"--stdio"){UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,StandardOutputEncoding=Utf}}){
   proc.Start();
   proc.StandardInput.WriteLine(JsonConvert.SerializeObject(new{jsonrpc="2.0",id=1,method="tools/call",@params=new{name="get_calendar_context",arguments=new{}}}));
   proc.StandardInput.Close();
   var line=proc.StandardOutput.ReadLineAsync();
   if(await Task.WhenAny(line,Task.Delay(6500))!=line){if(!proc.HasExited)proc.Kill();return false;}
   return JObject.Parse(await line).SelectToken("result.structuredContent.calendars") is JArray;
  }
 }
 async Task<object> Mcp(string op){
  string state=File.Exists(Helper)?Registration(op=="mcp.connect"):"error";
  if(state=="bound"&&op=="mcp.connect"){StartBridge();Set("access",true);}
  bool? verified=null;
  if(state=="bound"&&active&&op!="mcp.status")verified=await Probe();
  return new{state,enabled=active,node=Helper,bridge="--stdio",hasChatGPT=false,verified,
   message=state=="conflict"?"请在 MCP 设置中核对旧版路径，原配置已保留。":state=="disabled"?"请在客户端启用 dayflow。":state=="error"?"请检查配置和安装目录。":null};
 }
}
