using System.Text.RegularExpressions;

namespace FapQuickView.Service.Calendar;

public sealed class GoogleCalendarOptions
{
    public string ClientId { get; init; } = "";
    public string ClientSecret { get; init; } = "";
    public string ExtensionId { get; init; } = "";

    public bool IsConfigured =>
        ClientId.EndsWith(".apps.googleusercontent.com", StringComparison.Ordinal)
        && !string.IsNullOrWhiteSpace(ClientSecret)
        && Regex.IsMatch(ExtensionId, @"\A[a-p]{32}\z");
}
