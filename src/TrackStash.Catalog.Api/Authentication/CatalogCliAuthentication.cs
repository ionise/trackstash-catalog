using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.IdentityModel.Tokens;

namespace TrackStash.Catalog.Api.Authentication;

internal sealed record CatalogCliSettings(string Issuer, string ClientId, string RequiredGroup, Uri UserInfo)
{
    internal const string Scheme = "CatalogCli";
    internal const string Header = "X-Trackstash-CLI";

    internal static CatalogCliSettings? FromConfiguration(IConfiguration configuration, bool proxyEnabled)
    {
        var issuer = configuration["CatalogApi:CliOidcIssuer"];
        var clientId = configuration["CatalogApi:CliOidcClientId"];
        var group = configuration["CatalogApi:CliOidcRequiredGroup"];
        if (new[] { issuer, clientId, group }.All(string.IsNullOrWhiteSpace)) return null;
        if (!proxyEnabled || !Uri.TryCreate(issuer, UriKind.Absolute, out var address)
            || address.Scheme != Uri.UriSchemeHttps || !address.AbsolutePath.EndsWith('/')
            || address.AbsolutePath == "/" || address.Query.Length != 0 || address.Fragment.Length != 0
            || address.UserInfo.Length != 0 || string.IsNullOrWhiteSpace(clientId) || clientId.Any(char.IsWhiteSpace)
            || string.IsNullOrWhiteSpace(group) || group != group.Trim())
            throw new InvalidOperationException("Catalog CLI login requires a trusted proxy, an HTTPS issuer, client ID and required group.");
        return new(address.AbsoluteUri, clientId, group, new Uri(address.GetLeftPart(UriPartial.Authority) + "/application/o/userinfo/"));
    }

    internal static void AddServices(IServiceCollection services, CatalogCliSettings settings)
    {
        services.AddAuthentication().AddJwtBearer(Scheme, options =>
        {
            options.Authority = settings.Issuer;
            options.Audience = settings.ClientId;
            options.RequireHttpsMetadata = true;
            options.MapInboundClaims = false;
            options.TokenValidationParameters.ValidAlgorithms = [SecurityAlgorithms.RsaSha256];
            options.TokenValidationParameters.ValidIssuer = settings.Issuer;
            options.TokenValidationParameters.ValidAudience = settings.ClientId;
            options.TokenValidationParameters.IgnoreTrailingSlashWhenValidatingAudience = false;
            options.TokenValidationParameters.ClockSkew = TimeSpan.Zero;
        });
        services.AddHttpClient(Scheme, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(15);
            client.MaxResponseContentBufferSize = 65536;
        })
            .RedactLoggedHeaders(["Authorization"])
            .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });
    }
}

internal enum CatalogCliResult { Allowed, Unauthorized, Forbidden, Unavailable }

internal sealed class CatalogCliAuthentication(
    IHttpClientFactory clients, ILogger<CatalogCliAuthentication> logger)
{
    internal async Task<CatalogCliResult> AuthenticateAsync(HttpContext context, CatalogCliSettings settings)
    {
        var marker = context.Request.Headers[CatalogCliSettings.Header];
        var authorization = context.Request.Headers.Authorization;
        if (marker.Count != 1 || marker[0] != "1" || authorization.Count != 1
            || authorization[0] is not { } value || !value.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)
            || value.Length <= 7)
            return CatalogCliResult.Unauthorized;

        var auth = await context.AuthenticateAsync(CatalogCliSettings.Scheme);
        var subject = auth.Principal?.FindAll("sub").ToArray() ?? [];
        var clientsInToken = auth.Principal?.FindAll("azp").ToArray() ?? [];
        var scopes = auth.Principal?.FindAll("scope").SelectMany(claim => claim.Value.Split(' ', StringSplitOptions.RemoveEmptyEntries)).ToArray() ?? [];
        if (!auth.Succeeded || subject.Length != 1 || string.IsNullOrWhiteSpace(subject[0].Value)
            || clientsInToken.Length != 1 || clientsInToken[0].Value != settings.ClientId
            || !scopes.Contains("openid", StringComparer.Ordinal) || !scopes.Contains("profile", StringComparer.Ordinal))
            return CatalogCliResult.Unauthorized;

        using var request = new HttpRequestMessage(HttpMethod.Get, settings.UserInfo);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", value[7..]);
        try
        {
            using var response = await clients.CreateClient(CatalogCliSettings.Scheme)
                .SendAsync(request, context.RequestAborted);
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                return CatalogCliResult.Unauthorized;
            if (!response.IsSuccessStatusCode)
            {
                logger.LogWarning("Catalog CLI userinfo returned HTTP {StatusCode}", (int)response.StatusCode);
                return CatalogCliResult.Unavailable;
            }
            await using var stream = await response.Content.ReadAsStreamAsync(context.RequestAborted);
            using var info = await JsonDocument.ParseAsync(stream, cancellationToken: context.RequestAborted);
            var root = info.RootElement;
            if (root.ValueKind != JsonValueKind.Object
                || !root.TryGetProperty("sub", out var user) || user.ValueKind != JsonValueKind.String
                || user.GetString() != subject[0].Value
                || !root.TryGetProperty("groups", out var groups) || groups.ValueKind != JsonValueKind.Array)
                return CatalogCliResult.Unauthorized;
            return groups.EnumerateArray().Any(group => group.ValueKind == JsonValueKind.String
                && group.GetString() == settings.RequiredGroup) ? CatalogCliResult.Allowed : CatalogCliResult.Forbidden;
        }
        catch (HttpRequestException)
        {
            logger.LogWarning("Catalog CLI userinfo request failed");
            return CatalogCliResult.Unavailable;
        }
        catch (OperationCanceledException) when (!context.RequestAborted.IsCancellationRequested)
        {
            logger.LogWarning("Catalog CLI userinfo request timed out");
            return CatalogCliResult.Unavailable;
        }
        catch (JsonException)
        {
            logger.LogWarning("Catalog CLI userinfo returned invalid JSON");
            return CatalogCliResult.Unavailable;
        }
    }
}
