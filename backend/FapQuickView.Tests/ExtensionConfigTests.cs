using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FapQuickView.Service.Extension;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace FapQuickView.Tests;

public sealed class ExtensionConfigTests
{
    [Fact]
    public async Task GetConfigReturnsConfiguredValues()
    {
        using var app = new WebApplicationFactory<Program>();
        using var configured = app.WithWebHostBuilder(host =>
            host.ConfigureAppConfiguration((_, config) =>
                config.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["Extension:RequestTimeoutSeconds"] = "9",
                    ["Extension:MinimumSupportedVersion"] = "0.4.0"
                })));

        using var client = configured.CreateClient();
        using var response = await client.GetAsync("/api/v1/extension/config");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(9, payload.GetProperty("requestTimeoutSeconds").GetInt32());
        Assert.Equal("0.4.0", payload.GetProperty("minimumSupportedVersion").GetString());
        Assert.Equal(2, payload.EnumerateObject().Count());
    }

    [Theory]
    [InlineData(0, "0.3.0", false)]
    [InlineData(1, "0.3.0", true)]
    [InlineData(25, "0.3.0", true)]
    [InlineData(26, "0.3.0", false)]
    [InlineData(15, "0.3", false)]
    [InlineData(15, "0.3.0.1", false)]
    [InlineData(15, "invalid", false)]
    public void ConfigValidatesTimeoutAndVersion(int timeout, string version, bool expected)
    {
        var config = new ExtensionConfig
        {
            RequestTimeoutSeconds = timeout,
            MinimumSupportedVersion = version
        };

        Assert.Equal(expected, config.IsValid());
    }
}
