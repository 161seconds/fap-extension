using System.Net;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using FapQuickView.Service.Calendar;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Options;

namespace FapQuickView.API.Controllers;

[ApiController]
[Route("api/v1/extension/calendar")]
public sealed class GoogleCalendarController(IOptions<GoogleCalendarOptions> configuration, IHttpClientFactory http) : ControllerBase
{
    private const string CallbackUrl = "http://127.0.0.1:5163/api/v1/extension/calendar/callback";
    private const string Scope = "https://www.googleapis.com/auth/calendar.app.created";
    private GoogleCalendarOptions Options => configuration.Value;

    [HttpPost("authorize")]
    [Consumes("application/json")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public IActionResult Authorize(AuthorizationRequest input)
    {
        if (!Options.IsConfigured) return StatusCode(503);
        if (!FromExtension()) return StatusCode(403);
        if (!IsOpaqueValue(input.State) || !IsOpaqueValue(input.Challenge)) return BadRequest();

        var url = QueryHelpers.AddQueryString("https://accounts.google.com/o/oauth2/v2/auth",
            new Dictionary<string, string?>
            {
                ["client_id"] = Options.ClientId,
                ["redirect_uri"] = CallbackUrl,
                ["response_type"] = "code",
                ["scope"] = Scope,
                ["state"] = input.State,
                ["code_challenge"] = input.Challenge,
                ["code_challenge_method"] = "S256",
                ["access_type"] = "offline",
                ["prompt"] = "consent select_account"
            });

        return Ok(new { url });
    }

    [HttpGet("callback")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public IActionResult Callback(string? state, string? code, string? error)
    {
        if (!Options.IsConfigured) return StatusCode(503);
        if (!IsOpaqueValue(state) || (!IsGrant(code) && string.IsNullOrEmpty(error))) return BadRequest();

        Response.Headers["Referrer-Policy"] = "no-referrer";
        return Redirect(QueryHelpers.AddQueryString($"https://{Options.ExtensionId}.chromiumapp.org/google-calendar",
            new Dictionary<string, string?>
            {
                ["state"] = state,
                ["code"] = string.IsNullOrEmpty(error) ? code : null,
                ["error"] = string.IsNullOrEmpty(error) ? null : "authorization_failed"
            }));
    }

    [HttpPost("token")]
    [Consumes("application/json")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> Token(TokenRequest input, CancellationToken cancellationToken)
    {
        if (!Options.IsConfigured) return StatusCode(503);
        if (!FromExtension()) return StatusCode(403);

        var fields = new Dictionary<string, string>
        {
            ["client_id"] = Options.ClientId,
            ["client_secret"] = Options.ClientSecret
        };
        if (IsGrant(input.Code) && IsOpaqueValue(input.Verifier) && input.RefreshToken is null)
        {
            fields["grant_type"] = "authorization_code";
            fields["redirect_uri"] = CallbackUrl;
            fields["code"] = input.Code!;
            fields["code_verifier"] = input.Verifier!;
        }
        else if (IsGrant(input.RefreshToken) && input.Code is null && input.Verifier is null)
        {
            fields["grant_type"] = "refresh_token";
            fields["refresh_token"] = input.RefreshToken!;
        }
        else
        {
            return BadRequest();
        }

        try
        {
            using var payload = new FormUrlEncodedContent(fields);
            using var response = await http.CreateClient("google-calendar").PostAsync("token", payload, cancellationToken);
            var grant = await response.Content.ReadFromJsonAsync<GoogleToken>(cancellationToken);
            if (response.StatusCode == HttpStatusCode.BadRequest && grant?.Error == "invalid_grant") return Unauthorized();
            if (!response.IsSuccessStatusCode || !IsGrant(grant?.AccessToken)) return StatusCode(502);
            return Ok(new { grant!.AccessToken, grant.RefreshToken });
        }
        catch (Exception error) when (error is HttpRequestException or JsonException
            || error is OperationCanceledException && !cancellationToken.IsCancellationRequested)
        {
            return StatusCode(502);
        }
    }

    private bool FromExtension() => Request.Headers.Origin == $"chrome-extension://{Options.ExtensionId}";
    private static bool IsOpaqueValue(string? value) => value is not null && Regex.IsMatch(value, @"\A[A-Za-z0-9_-]{43}\z");
    private static bool IsGrant(string? value) => !string.IsNullOrWhiteSpace(value) && value.Length <= 4096;

    public sealed record AuthorizationRequest(string? State, string? Challenge);
    public sealed record TokenRequest(string? Code, string? Verifier, string? RefreshToken);

    private sealed record GoogleToken(
        [property: JsonPropertyName("access_token")] string? AccessToken,
        [property: JsonPropertyName("refresh_token")] string? RefreshToken,
        [property: JsonPropertyName("error")] string? Error);
}
