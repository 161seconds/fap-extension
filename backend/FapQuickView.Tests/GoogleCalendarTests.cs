using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace FapQuickView.Tests;

public sealed class GoogleCalendarTests
{
    private const string Route = "/api/v1/extension/calendar";
    private const string ExtensionId = "abcdefghijklmnopabcdefghijklmnop";
    private const string Callback = "http://127.0.0.1:5163" + Route + "/callback";
    private static readonly string State = new('a', 43);
    private static readonly string Verifier = new('b', 43);

    [Fact]
    public async Task OnlyConfiguredExtensionCanStartOAuth()
    {
        using var application = new WebApplicationFactory<Program>();
        using var configured = WithGoogleSettings(application);
        using var client = configured.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        var input = new { state = State, challenge = Verifier };

        using var forbidden = await client.PostAsJsonAsync(Route + "/authorize", input);
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        client.DefaultRequestHeaders.Add("Origin", "chrome-extension://" + ExtensionId);

        using var response = await client.PostAsJsonAsync(Route + "/authorize", input);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>();
        var url = new Uri(result.GetProperty("url").GetString()!);
        var query = QueryHelpers.ParseQuery(url.Query);
        Assert.Equal("accounts.google.com", url.Host);
        Assert.Equal(Callback, query["redirect_uri"].ToString());
        Assert.Equal("https://www.googleapis.com/auth/calendar.app.created", query["scope"].ToString());
        Assert.Equal("S256", query["code_challenge_method"].ToString());
        Assert.Equal(Verifier, query["code_challenge"].ToString());
        Assert.False(query.ContainsKey("client_secret"));

        using var callback = await client.GetAsync(Route + "/callback?state=" + State + "&code=sample-code");
        Assert.Equal(HttpStatusCode.Redirect, callback.StatusCode);
        Assert.Equal(ExtensionId + ".chromiumapp.org", callback.Headers.Location!.Host);
        Assert.Equal("/google-calendar", callback.Headers.Location.AbsolutePath);
        Assert.True(callback.Headers.CacheControl?.NoStore);
        Assert.Equal("sample-code", QueryHelpers.ParseQuery(callback.Headers.Location.Query)["code"].ToString());
    }

    [Fact]
    public async Task TokenExchangeSendsSecretOnlyToGoogle()
    {
        using var application = new WebApplicationFactory<Program>();
        using var configured = WithGoogleSettings(application);
        using var client = configured.CreateClient();
        client.DefaultRequestHeaders.Add("Origin", "chrome-extension://" + ExtensionId);
        using var response = await client.PostAsJsonAsync(Route + "/token", new { code = "sample-code", verifier = Verifier });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        var token = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("sample-access", token.GetProperty("accessToken").GetString());
        Assert.Equal("sample-refresh", token.GetProperty("refreshToken").GetString());
        Assert.False(token.TryGetProperty("clientSecret", out _));
    }

    private static WebApplicationFactory<Program> WithGoogleSettings(WebApplicationFactory<Program> application) =>
        application.WithWebHostBuilder(host =>
        {
            host.ConfigureAppConfiguration((_, builder) => builder.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["GoogleCalendar:ClientId"] = "test.apps.googleusercontent.com",
                ["GoogleCalendar:ClientSecret"] = "sample-secret",
                ["GoogleCalendar:ExtensionId"] = ExtensionId
            }));
            host.ConfigureTestServices(services => services.AddHttpClient("google-calendar")
                .ConfigurePrimaryHttpMessageHandler(() => new GoogleHandler()));
        });

    private sealed class GoogleHandler : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal("https://oauth2.googleapis.com/token", request.RequestUri?.AbsoluteUri);
            var form = QueryHelpers.ParseQuery(await request.Content!.ReadAsStringAsync(cancellationToken));
            Assert.Equal("sample-secret", form["client_secret"].ToString());
            Assert.Equal("authorization_code", form["grant_type"].ToString());
            Assert.Equal(Callback, form["redirect_uri"].ToString());
            Assert.Equal(Verifier, form["code_verifier"].ToString());
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = JsonContent.Create(new { access_token = "sample-access", refresh_token = "sample-refresh" })
            };
        }
    }
}
