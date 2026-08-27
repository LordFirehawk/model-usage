using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Threading;
using Forms = System.Windows.Forms;

namespace ModelUsage.WindowsClient;

public partial class App : System.Windows.Application
{
    private Forms.NotifyIcon? _trayIcon;
    private MainWindow? _window;
    private DispatcherTimer? _timer;
    private Icon? _dynamicIcon;

    protected override void OnStartup(System.Windows.StartupEventArgs e)
    {
        base.OnStartup(e);
        ShutdownMode = System.Windows.ShutdownMode.OnExplicitShutdown;

        _window = new MainWindow();
        _window.PayloadChanged += UpdateTray;

        var menu = new Forms.ContextMenuStrip();
        menu.Items.Add("Open Model Usage", null, (_, _) => _window.ToggleNearTray());
        menu.Items.Add("Open full dashboard", null, (_, _) => OpenDashboard());
        menu.Items.Add(new Forms.ToolStripSeparator());
        menu.Items.Add("Quit", null, (_, _) => Shutdown());

        _dynamicIcon = CreatePercentIcon(null);
        _trayIcon = new Forms.NotifyIcon
        {
            Visible = true,
            Text = "Model Usage — loading",
            ContextMenuStrip = menu,
            Icon = _dynamicIcon,
        };
        _trayIcon.MouseClick += (_, args) =>
        {
            if (args.Button == Forms.MouseButtons.Left)
                _window.ToggleNearTray();
        };

        _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(30) };
        _timer.Tick += async (_, _) => await _window.LoadUsageAsync(live: true);
        _timer.Start();
        _ = _window.LoadUsageAsync(live: true);
    }

    private void UpdateTray(TrayPayload payload)
    {
        if (_trayIcon is null) return;
        var window = payload.SelectedWindow;
        var percent = window?.RemainingPercent;
        var resetSuffix = string.IsNullOrWhiteSpace(window?.ResetDescription)
            ? ""
            : $" · resets in {window?.ResetDescription}";
        _trayIcon.Text = percent is null
            ? $"Model Usage — {payload.SelectedProviderName} unavailable"
            : $"{payload.SelectedProviderName} — {percent:0}% five-hour remaining{resetSuffix}";

        var previous = _dynamicIcon;
        _dynamicIcon = CreatePercentIcon(percent);
        _trayIcon.Icon = _dynamicIcon;
        previous?.Dispose();
    }

    private static Icon CreatePercentIcon(double? percent)
    {
        using var bitmap = new Bitmap(64, 64);
        using var graphics = Graphics.FromImage(bitmap);
        graphics.SmoothingMode = SmoothingMode.AntiAlias;
        graphics.Clear(Color.Transparent);

        var value = percent is null ? -1 : Math.Clamp(percent.Value, 0, 100);
        var accent = value switch
        {
            >= 80 => ColorTranslator.FromHtml("#38bdf8"),
            >= 60 => ColorTranslator.FromHtml("#34d399"),
            >= 40 => ColorTranslator.FromHtml("#facc15"),
            >= 20 => ColorTranslator.FromHtml("#fb923c"),
            >= 0 => ColorTranslator.FromHtml("#fb7185"),
            _ => Color.FromArgb(148, 163, 184),
        };
        using var background = new SolidBrush(Color.FromArgb(235, 15, 23, 42));
        using var border = new Pen(accent, 4);
        graphics.FillEllipse(background, 2, 2, 60, 60);
        graphics.DrawEllipse(border, 3, 3, 58, 58);

        var text = value < 0 ? "—" : Math.Round(value).ToString();
        using var font = new Font("Segoe UI", text.Length >= 3 ? 17 : 21, FontStyle.Bold, GraphicsUnit.Pixel);
        using var brush = new SolidBrush(accent);
        var size = graphics.MeasureString(text, font);
        graphics.DrawString(text, font, brush, (64 - size.Width) / 2 - 2, (64 - size.Height) / 2);
        if (value >= 0)
        {
            using var percentFont = new Font("Segoe UI", 10, FontStyle.Bold, GraphicsUnit.Pixel);
            graphics.DrawString("%", percentFont, brush, 47, 36);
        }

        var handle = bitmap.GetHicon();
        try
        {
            return (Icon)Icon.FromHandle(handle).Clone();
        }
        finally
        {
            DestroyIcon(handle);
        }
    }

    private static void OpenDashboard() =>
        Process.Start(new ProcessStartInfo("http://127.0.0.1:3999")
        {
            UseShellExecute = true,
        });

    protected override void OnExit(System.Windows.ExitEventArgs e)
    {
        _timer?.Stop();
        if (_trayIcon is not null)
        {
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
        }
        _dynamicIcon?.Dispose();
        base.OnExit(e);
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool DestroyIcon(IntPtr handle);
}
