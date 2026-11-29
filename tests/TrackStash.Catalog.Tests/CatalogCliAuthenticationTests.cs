using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;

namespace TrackStash.Catalog.Tests;

public sealed partial class LabelApiTests
{
    private sealed class CliUserInfoHandler : HttpMessageHandler
    {
        public HttpStatusCode Status { get; set; } = HttpStatusCode.OK;
        public string Body { get; set; } = """{"sub":"approved","groups":["catalog-approved"]}""";
        public int Calls { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal("https://auth.example.test/application/o/userinfo/", request.RequestUri!.AbsoluteUri);
            Assert.Equal("Bearer", request.Headers.Authorization?.Scheme);
            Calls++;
            return Task.FromResult(new HttpResponseMessage(Status) { Content = new StringContent(Body, Encoding.UTF8, "application/json") });
        }
    }

    private sealed class CliHttpClientFactory(CliUserInfoHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    [Fact]
    public async Task BrowserCli_RequiresValidAccessTokenAndCurrentGroupMembership()
    {
        const string issuer = "https://auth.example.test/application/o/trackstash-cli/";
        const string origin = "https://catalog.example.test";
        const string clientId = "trackstash-cli";
        using var rsa = RSA.Create(2048);
        var key = new RsaSecurityKey(rsa) { KeyId = "test-key" };
        var handler = new CliUserInfoHandler();
        var db = _path + ".cli-remote";
        await using var app = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> {
                ["CatalogApi:PublicOrigin"] = origin, ["CatalogApi:TrustedProxyIp"] = "192.0.2.10",
                ["CatalogApi:ListenAddress"] = "0.0.0.0", ["CatalogApi:TrustedProxyIdentity"] = "true",
                ["CatalogApi:TrustedProxyLogoutPath"] = "/outpost.goauthentik.io/sign_out",
                ["CatalogApi:RemoteInventoryDatabasePath"] = db, ["CatalogApi:InventoryDeviceId"] = "mac",
                ["CatalogApi:InventoryOwnerId"] = "owner", ["CatalogApi:InventoryDeviceToken"] = "test-device-token-distinct-from-admin-123456",
                ["CatalogApi:CliOidcIssuer"] = issuer, ["CatalogApi:CliOidcClientId"] = clientId,
                ["CatalogApi:CliOidcRequiredGroup"] = "catalog-approved"
            });
            builder.Services.AddSingleton<IHttpClientFactory>(new CliHttpClientFactory(handler));
            builder.Services.Configure<JwtBearerOptions>("CatalogCli", options =>
            {
                options.Configuration = new OpenIdConnectConfiguration { Issuer = issuer };
                options.Configuration.SigningKeys.Add(key);
            });
        });
        await app.StartAsync();

        string Token(string tokenIssuer = issuer, string audience = clientId, string azp = clientId,
            string scope = "openid profile", string subject = "approved", bool expired = false, SecurityKey? signingKey = null)
            => new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(tokenIssuer, audience,
                [new Claim("sub", subject), new Claim("azp", azp), new Claim("scope", scope)],
                expires: DateTime.UtcNow.AddMinutes(expired ? -1 : 5),
                signingCredentials: new SigningCredentials(signingKey ?? key, SecurityAlgorithms.RsaSha256)));

        Task<HttpContext> Send(string? token = null, string? requestOrigin = origin, string peer = "192.0.2.10",
            string method = "GET", string path = "/api/v1/remote-inventory/source", bool marker = true)
            => app.GetTestServer().SendAsync(context =>
            {
                context.Connection.RemoteIpAddress = IPAddress.Parse(peer);
                context.Request.Host = new HostString("catalog.example.test");
                context.Request.Headers["X-Forwarded-Proto"] = "https";
                context.Request.Headers["X-Trackstash-User"] = "forged";
                context.Request.Headers.Cookie = "session=forged";
                if (marker) context.Request.Headers["X-Trackstash-CLI"] = "1";
                if (token is not null) context.Request.Headers.Authorization = "Bearer " + token;
                if (requestOrigin is not null) context.Request.Headers.Origin = requestOrigin;
                context.Request.Method = method;
                context.Request.Path = path;
                if (method == "POST")
                {
                    context.Features.Set<IHttpRequestBodyDetectionFeature>(new RequestBodyDetection());
                    var body = Encoding.UTF8.GetBytes("""{"items":[]}""");
                    context.Request.ContentType = "application/json";
                    context.Request.ContentLength = body.Length;
                    context.Request.Body = new MemoryStream(body);
                }
            });

        var valid = Token();
        Assert.Equal(401, (await Send()).Response.StatusCode);
        Assert.Equal(401, (await Send("invalid")).Response.StatusCode);
        Assert.Equal(401, (await Send(Token(tokenIssuer: "https://other.example.test/"))).Response.StatusCode);
        Assert.Equal(401, (await Send(Token(audience: "other-client"))).Response.StatusCode);
        Assert.Equal(401, (await Send(Token(azp: "other-client"))).Response.StatusCode);
        Assert.Equal(401, (await Send(Token(scope: "openid"))).Response.StatusCode);
        Assert.Equal(401, (await Send(Token(expired: true))).Response.StatusCode);
        using var otherRsa = RSA.Create(2048);
        Assert.Equal(401, (await Send(Token(signingKey: new RsaSecurityKey(otherRsa)))).Response.StatusCode);
        Assert.Equal(0, handler.Calls);
        Assert.Equal(403, (await Send(valid, peer: "192.0.2.11")).Response.StatusCode);
        Assert.Equal(200, (await Send(valid)).Response.StatusCode);
        Assert.Equal(403, (await Send(valid, requestOrigin: null, method: "POST",
            path: "/api/v1/remote-inventory/admin-batches")).Response.StatusCode);
        Assert.Equal(400, (await Send(valid, method: "POST", path: "/api/v1/remote-inventory/admin-batches")).Response.StatusCode);
        handler.Body = """{"sub":"approved","groups":[]}""";
        Assert.Equal(403, (await Send(valid)).Response.StatusCode);
        handler.Body = """{"sub":"another-user","groups":["catalog-approved"]}""";
        Assert.Equal(401, (await Send(valid)).Response.StatusCode);
        handler.Status = HttpStatusCode.Unauthorized;
        Assert.Equal(401, (await Send(valid)).Response.StatusCode);
        handler.Status = HttpStatusCode.ServiceUnavailable;
        Assert.Equal(503, (await Send(valid)).Response.StatusCode);
    }
}
