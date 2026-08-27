using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using System.Windows;

namespace ModelUsage.WindowsClient;

public partial class MainWindow : Window
{
    private static readonly Uri ApiUri = new("http://127.0.0.1:3999/api/tray");
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(90) };
    private readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);
    private bool _loading;

    public event Action<TrayPayload>? PayloadChanged;

    public MainWindow()
    {
        InitializeComponent();
        Deactivated += (_, _) => Hide();
    }

    public async Task LoadUsageAsync(bool live = false)
    {
        if (_loading) return;
        _loading = true;
        try
        {
            var uri = live ? new Uri($"{ApiUri}?live=1") : ApiUri;
            var payload = await _http.GetFromJsonAsync<TrayPayload>(uri, _json);
            if (payload is null || payload.SchemaVersion != 1)
                throw new InvalidDataException("Unsupported tray response.");

            DataContext = payload;
            PayloadChanged?.Invoke(payload);
        }
        catch (Exception error)
        {
            var offline = new TrayPayload
            {
                Available = false,
                SelectedProviderName = "Model Usage",
                Error = $"Start Model Usage on port 3999. {error.Message}",
                Providers =
                [
                    new TrayProvider
                    {
                        Id = "codex",
                        DisplayName = "Dashboard unavailable",
                        Error = error.Message,
                        Available = false,
                    },
                ],
            };
            DataContext = offline;
            PayloadChanged?.Invoke(offline);
        }
        finally
        {
            _loading = false;
        }
    }

    public void ToggleNearTray()
    {
        if (IsVisible)
        {
            Hide();
            return;
        }

        var cursor = System.Windows.Forms.Cursor.Position;
        var workArea = System.Windows.Forms.Screen.FromPoint(cursor).WorkingArea;
        Left = workArea.Right - Width - 12;
        Top = workArea.Bottom - Height - 12;
        Show();
        Activate();
        _ = LoadUsageAsync();
    }

    private async void Refresh_Click(object sender, RoutedEventArgs e) =>
        await LoadUsageAsync(live: true);

    private void OpenDashboard_Click(object sender, RoutedEventArgs e) =>
        Process.Start(new ProcessStartInfo("http://127.0.0.1:3999")
        {
            UseShellExecute = true,
        });
}
