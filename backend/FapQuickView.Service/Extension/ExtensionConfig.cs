namespace FapQuickView.Service.Extension;

public sealed class ExtensionConfig
{
    public const string SectionName = "Extension";

    public int RequestTimeoutSeconds { get; init; }
    public string MinimumSupportedVersion { get; init; } = "";

    public bool IsValid() =>
        RequestTimeoutSeconds is >= 1 and <= 25
        && Version.TryParse(MinimumSupportedVersion, out var version)
        && version.Build >= 0
        && version.Revision == -1;
}
