using System;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class Dayflow : Form
{
    private const string Host = "dayflow.example";
    private readonly WebView2 view = new WebView2();
    private readonly NotifyIcon tray = new NotifyIcon();

    [STAThread]
    private static void Main()
    {
        bool first;
        using (var mutex = new Mutex(true, @"Local\Dayflow.Calendar", out first))
        {
            // Two renderers could overwrite each other's localStorage snapshots.
            if (!first)
            {
                MessageBox.Show("Dayflow 已在运行。", "Dayflow");
                return;
            }
            Application.EnableVisualStyles();
            Application.Run(new Dayflow());
        }
    }

    private Dayflow()
    {
        Text = "Dayflow";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        var area = Screen.FromPoint(Cursor.Position).WorkingArea;
        Size = new Size(Math.Min(1200, area.Width), Math.Min(820, area.Height));
        view.Dock = DockStyle.Fill;
        view.AllowExternalDrop = false;
        Controls.Add(view);
        tray.Icon = Icon;
        tray.Text = Text;
        tray.DoubleClick += RestoreWindow;
        tray.BalloonTipClicked += RestoreWindow;
        FormClosed += delegate { tray.Dispose(); };
    }

    private void RestoreWindow(object sender, EventArgs args)
    {
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
    }

    private static bool IsLocal(string url)
    {
        Uri uri;
        return Uri.TryCreate(url, UriKind.Absolute, out uri) &&
            uri.Scheme == "https" && uri.Host == Host && uri.IsDefaultPort;
    }

    protected override async void OnShown(EventArgs args)
    {
        base.OnShown(args);
        try
        {
            var web = Path.Combine(Application.StartupPath, "www");
            if (!File.Exists(Path.Combine(web, "index.html")))
                throw new FileNotFoundException("请完整解压 Dayflow 压缩包。");

            var profile = Path.Combine(Environment.GetFolderPath(
                Environment.SpecialFolder.LocalApplicationData), "Dayflow", "WebView2");
            var env = await CoreWebView2Environment.CreateAsync(null, profile);
            if (IsDisposed) return;
            await view.EnsureCoreWebView2Async(env);
            if (IsDisposed) return;
            var core = view.CoreWebView2;
            core.SetVirtualHostNameToFolderMapping(Host, web, CoreWebView2HostResourceAccessKind.Deny);
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsWebMessageEnabled = false;
            core.NavigationStarting += (s, e) => e.Cancel = !IsLocal(e.Uri);
            core.NewWindowRequested += (s, e) => e.Handled = true;
            core.PermissionRequested += (s, e) =>
            {
                if (e.PermissionKind == CoreWebView2PermissionKind.Notifications && IsLocal(e.Uri))
                    e.State = CoreWebView2PermissionState.Allow;
            };
            core.NotificationReceived += (s, e) =>
            {
                e.Handled = true;
                if (!IsLocal(e.SenderOrigin)) return;
                tray.Visible = true;
                tray.ShowBalloonTip(5000, e.Notification.Title, e.Notification.Body, ToolTipIcon.Info);
            };
            core.Navigate("https://" + Host + "/index.html");
        }
        catch (Exception error)
        {
            if (IsDisposed) return;
            MessageBox.Show(this, "无法启动 Dayflow。请安装或更新 Microsoft Edge WebView2 Runtime。\n" +
                error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }
}
