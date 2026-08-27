using System.Text.Json.Serialization;
using System.Windows;

namespace ModelUsage.WindowsClient;

public sealed class TrayPayload
{
    public int SchemaVersion { get; set; }
    public string SelectedProvider { get; set; } = "codex";
    public string SelectedProviderName { get; set; } = "Codex";
    public string QuotaWindow { get; set; } = "five-hour";
    public bool Available { get; set; }
    public TrayWindow? SelectedWindow { get; set; }
    public string? Error { get; set; }
    public string RefreshedAt { get; set; } = "";
    public List<TrayProvider> Providers { get; set; } = [];
    public List<TrayRanking> Ranking { get; set; } = [];
    public List<FreeModel> FreeModels { get; set; } = [];

    [JsonIgnore]
    public string Headline => SelectedWindow is null
        ? $"{SelectedProviderName} · unavailable"
        : $"{SelectedProviderName} · {SelectedWindow.RemainingPercent:0}% five-hour"
          + (string.IsNullOrWhiteSpace(SelectedWindow.ResetDescription)
              ? ""
              : $" · resets in {SelectedWindow.ResetDescription}");

    [JsonIgnore]
    public string RefreshedLabel => DateTimeOffset.TryParse(RefreshedAt, out var value)
        ? $"Updated {value.ToLocalTime():ddd HH:mm}"
        : "Waiting for Model Usage";
}

public sealed class TrayWindow
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public double RemainingPercent { get; set; }
    public string? ResetDescription { get; set; }
}

public sealed class TrayProvider
{
    public string Id { get; set; } = "";
    public string DisplayName { get; set; } = "";
    public string? Plan { get; set; }
    public bool Available { get; set; }
    public string? Error { get; set; }
    public string LastUpdated { get; set; } = "";
    public List<TrayLimit> Limits { get; set; } = [];

    [JsonIgnore]
    public string StatusLabel => Available ? "CONNECTED" : "UNAVAILABLE";

    [JsonIgnore]
    public string StatusColor => Available ? "#34d399" : "#fb7185";

    [JsonIgnore]
    public Visibility PlanVisibility => string.IsNullOrWhiteSpace(Plan)
        ? Visibility.Collapsed
        : Visibility.Visible;

    [JsonIgnore]
    public Visibility ErrorVisibility => string.IsNullOrWhiteSpace(Error)
        ? Visibility.Collapsed
        : Visibility.Visible;
}

public sealed class TrayRanking
{
    public string Provider { get; set; } = "";
    public string DisplayName { get; set; } = "";
    public double Score { get; set; }
    public string? BottleneckLimitName { get; set; }
    public bool Available { get; set; }

    [JsonIgnore]
    public string ScoreLabel => Available ? $"{Score:0}%" : "n/a";

    [JsonIgnore]
    public string DetailLabel => BottleneckLimitName ?? "Unavailable";
}

public sealed class FreeModel
{
    public string Id { get; set; } = "";
    public string DisplayName { get; set; } = "";
    public string? Note { get; set; }

    [JsonIgnore]
    public string Badge => Note ?? "FREE";
}

public sealed class TrayLimit
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public double? RemainingPercent { get; set; }
    public string ValueLabel { get; set; } = "—";
    public string? ResetDescription { get; set; }

    [JsonIgnore]
    public double ProgressValue => RemainingPercent ?? 0;

    [JsonIgnore]
    public Visibility ProgressVisibility => RemainingPercent is null
        ? Visibility.Collapsed
        : Visibility.Visible;

    [JsonIgnore]
    public string ResetLabel => string.IsNullOrWhiteSpace(ResetDescription)
        ? ""
        : $"Reset {ResetDescription}";
}
