using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using TrackStash.Catalog.Api;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace TrackStash.Catalog.Tests;

public sealed partial class LabelApiTests
{
    [Fact]
    public async Task NamedIdentity_TrackEvidenceIsSavedAndRemovableWithoutChangingCatalogFields()
    {
        await ImportSql(TrackFixture);
        await ImportSql("""
            INSERT INTO placement_external_ref(placement_id,source,external_id,is_primary)
            VALUES('t-new-2','beatport','123',1);
            INSERT INTO artist_external_ref(artist_id,source,external_id,is_primary,payload_json)
            VALUES('t-other','sonovault','30',0,'{"Track":{"title":"Older provider payload"}}');
            """);
        var factory = new EnrichmentHttpFactory
        {
            LinksJson = """{"track_id":7,"links":[{"source":"beatport","external_id":"123","url":"https://www.beatport.com/track/-/123"}]}""",
            ResponseJson = """
                {"id":7,"title":"Shared tune","isrc":"GBTRK0000001","artists":[{"id":8,"name":"Zed Primary","is_primary":true}],
                 "releases":[{"id":9,"title":"Representative","label":{"id":3,"name":"Label"}}]}
                """
        };
        await using var app = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["CatalogApi:SonoVaultApiKey"] = "test-key" });
            builder.Services.AddSingleton<IHttpClientFactory>(factory);
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
        var trackLookup = await client.PostAsync("/api/v1/enrichment/sonovault/tracks/beatport/123", null);
        Assert.Equal(HttpStatusCode.OK, trackLookup.StatusCode);
        var lookup = await trackLookup.Content.ReadFromJsonAsync<JsonElement>();
        var evidenceId = lookup.GetProperty("evidenceId").GetString();
        Assert.False(string.IsNullOrEmpty(evidenceId));
        Assert.Equal(2, factory.Count);

        var artistBefore = await client.GetAsync("/api/v1/artists/t-primary");
        factory.ResponseJson = """{"id":8,"name":"Zed Primary"}""";
        async Task<HttpResponseMessage> AcceptArtist(string artistId, string candidateId, System.Net.Http.Headers.EntityTagHeaderValue etag,
            string? evidence = null, string placement = "t-new-2")
        {
            var request = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/artists/{artistId}/enrichment/sonovault/accept")
            {
                Content = JsonContent.Create(new { candidateId, confirmed = true, evidenceId = evidence ?? evidenceId, releaseId = "t-new", placementId = placement }),
            };
            request.Headers.IfMatch.Add(etag);
            return await client.SendAsync(request);
        }
        await ProblemAsync(await AcceptArtist("t-primary", "10", artistBefore.Headers.ETag!), 409, "enrichment_evidence_conflict");
        await ProblemAsync(await AcceptArtist("t-primary", "8", artistBefore.Headers.ETag!, evidence: "missing"), 409, "enrichment_evidence_expired");
        await ProblemAsync(await AcceptArtist("t-primary", "8", artistBefore.Headers.ETag!, placement: "missing"), 412, "enrichment_state_changed");
        var unrelated = await client.GetAsync("/api/v1/artists/t-other");
        Assert.Equal(HttpStatusCode.OK, unrelated.StatusCode);
        await ProblemAsync(await AcceptArtist("t-other", "8", unrelated.Headers.ETag!), 409, "enrichment_evidence_conflict");
        Assert.Equal(2, factory.Count);
        var accepted = await AcceptArtist("t-primary", "8", artistBefore.Headers.ETag!);
        Assert.Equal(HttpStatusCode.OK, accepted.StatusCode);
        var artist = await client.GetFromJsonAsync<JsonElement>("/api/v1/artists/t-primary");
        Assert.Equal("Zed Primary", artist.GetProperty("name").GetString());
        var reference = Assert.Single(artist.GetProperty("externalReferences").EnumerateArray(), r => r.GetProperty("source").GetString() == "sonovault");
        Assert.Equal("123", reference.GetProperty("trackEvidence").GetProperty("track").GetProperty("beatportTrackId").GetString());
        Assert.Equal("t-new-2", reference.GetProperty("trackEvidence").GetProperty("placementId").GetString());
        Assert.Equal(3, factory.Count);

        var other = await client.GetAsync("/api/v1/artists/t-other");
        await ProblemAsync(await AcceptArtist("t-other", "8", other.Headers.ETag!), 409, "enrichment_identity_conflict");
        Assert.Equal(3, factory.Count);
        await ProblemAsync(await AcceptArtist("t-primary", "8", artistBefore.Headers.ETag!), 412, "enrichment_state_changed");

        factory.ResponseJson = """{"id":10,"name":"Zed Primary"}""";
        var addSecond = new HttpRequestMessage(HttpMethod.Post, "/api/v1/artists/t-primary/enrichment/sonovault/accept")
        {
            Content = JsonContent.Create(new { candidateId = "10", confirmed = true }),
        };
        addSecond.Headers.IfMatch.Add(accepted.Headers.ETag!);
        var secondAccepted = await client.SendAsync(addSecond);
        Assert.Equal(HttpStatusCode.OK, secondAccepted.StatusCode);
        var remove = new HttpRequestMessage(HttpMethod.Delete, "/api/v1/artists/t-primary/enrichment/sonovault/identities/8");
        remove.Headers.IfMatch.Add(secondAccepted.Headers.ETag!);
        Assert.Equal(HttpStatusCode.OK, (await client.SendAsync(remove)).StatusCode);
        artist = await client.GetFromJsonAsync<JsonElement>("/api/v1/artists/t-primary");
        Assert.Equal("Zed Primary", artist.GetProperty("name").GetString());
        Assert.Equal("10", Assert.Single(artist.GetProperty("externalReferences").EnumerateArray()).GetProperty("externalId").GetString());
        Assert.Equal(4, factory.Count);

        var releaseBefore = await client.GetAsync("/api/v1/releases/t-new");
        factory.ResponseJson = """{"id":9,"title":"Representative"}""";
        var acceptRelease = new HttpRequestMessage(HttpMethod.Post, "/api/v1/releases/t-new/enrichment/sonovault/accept")
        {
            Content = JsonContent.Create(new { candidateId = "9", confirmed = true, evidenceId, releaseId = "t-new", placementId = "t-new-2" }),
        };
        acceptRelease.Headers.IfMatch.Add(releaseBefore.Headers.ETag!);
        var releaseAccepted = await client.SendAsync(acceptRelease);
        Assert.Equal(HttpStatusCode.OK, releaseAccepted.StatusCode);
        var release = await client.GetFromJsonAsync<JsonElement>("/api/v1/releases/t-new");
        var releaseReference = Assert.Single(release.GetProperty("externalReferences").EnumerateArray(), r => r.GetProperty("source").GetString() == "sonovault");
        Assert.Equal("9", releaseReference.GetProperty("trackEvidence").GetProperty("candidateId").GetString());
        Assert.Equal(5, factory.Count);
        var removeRelease = new HttpRequestMessage(HttpMethod.Delete, "/api/v1/releases/t-new/enrichment/sonovault/identities/9");
        removeRelease.Headers.IfMatch.Add(releaseAccepted.Headers.ETag!);
        Assert.Equal(HttpStatusCode.OK, (await client.SendAsync(removeRelease)).StatusCode);
        release = await client.GetFromJsonAsync<JsonElement>("/api/v1/releases/t-new");
        Assert.DoesNotContain(release.GetProperty("externalReferences").EnumerateArray(), r => r.GetProperty("source").GetString() == "sonovault");
        Assert.Equal(5, factory.Count);
    }

    [Fact]
    public async Task LabelSonoVaultSearch_ExposesCursorAndFetchesOnlyTheRequestedPage()
    {
        await ImportSql(TrackFixture);
        var factory = new EnrichmentHttpFactory
        {
            ResponseJson = """{"results":[{"id":8,"name":"Label"}],"next_cursor":"next-page"}"""
        };
        await using var app = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["CatalogApi:SonoVaultApiKey"] = "test-key" });
            builder.Services.AddSingleton<IHttpClientFactory>(factory);
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
        var response = await client.PostAsync("/api/v1/labels/t-label/enrichment/sonovault?cursor=first%2Fpage", null);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("next-page", (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("nextCursor").GetString());
        Assert.Contains("cursor=first%2Fpage", factory.LastUri!.Query);
        Assert.Equal(1, factory.Count);
        await ProblemAsync(await client.PostAsync("/api/v1/labels/t-label/enrichment/sonovault?cursor=", null), 400, "enrichment_query_incomplete");
        await ProblemAsync(await client.PostAsync("/api/v1/labels/t-label/enrichment/sonovault?cursor=a&cursor=b", null), 400, "validation_failed");
        Assert.Equal(1, factory.Count);
    }

    [Fact]
    public async Task LabelCandidateReleases_AreReadOnlyAndExposeProviderPaging()
    {
        await ImportSql(TrackFixture);
        var factory = new EnrichmentHttpFactory
        {
            ResponseJson = """{"results":[{"id":99,"title":"Example","label":{"id":8,"name":"Label"}}],"next_cursor":"more"}"""
        };
        await using var app = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["CatalogApi:SonoVaultApiKey"] = "test-key" });
            builder.Services.AddSingleton<IHttpClientFactory>(factory);
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
        var response = await client.PostAsync("/api/v1/labels/t-label/enrichment/sonovault/candidates/8/releases?cursor=page", null);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("more", body.GetProperty("nextCursor").GetString());
        Assert.Equal("8", body.GetProperty("items")[0].GetProperty("labelId").GetString());
        Assert.Equal("/v1/labels/8/releases?limit=25&cursor=page", factory.LastUri!.PathAndQuery);
        Assert.Equal(1, factory.Count);
        await ProblemAsync(await client.PostAsync("/api/v1/labels/t-label/enrichment/sonovault/candidates/08/releases", null), 400, "validation_failed");
        await ProblemAsync(await client.PostAsync("/api/v1/labels/missing/enrichment/sonovault/candidates/8/releases", null), 404, "label_not_found");
        Assert.Equal(1, factory.Count);
        Assert.Equal(0, await ImportCount("label_observation WHERE source='sonovault'"));
    }

    [Fact]
    public async Task LabelSonoVaultMultipleIdentities_AreAdditiveAndNameSearchCanPage()
    {
        await ImportSql(TrackFixture);
        var factory = new EnrichmentHttpFactory { ResponseJson = """{"id":8,"name":"Track label"}""" };
        await using var app = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["CatalogApi:SonoVaultApiKey"] = "test-key" });
            builder.Services.AddSingleton<IHttpClientFactory>(factory);
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
        var original = await client.GetAsync("/api/v1/labels/t-label");
        async Task<HttpResponseMessage> Accept(string id, System.Net.Http.Headers.EntityTagHeaderValue tag)
        {
            var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/labels/t-label/enrichment/sonovault/accept")
                { Content = JsonContent.Create(new { candidateId = id, confirmed = true }) };
            request.Headers.IfMatch.Add(tag);
            return await client.SendAsync(request);
        }
        var first = await Accept("8", original.Headers.ETag!);
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        factory.ResponseJson = """{"id":9,"name":"Track label"}""";
        var second = await Accept("9", first.Headers.ETag!);
        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        var label = (await client.GetFromJsonAsync<LabelResponse>("/api/v1/labels/t-label"))!;
        Assert.Equal(["8", "9"], label.ExternalReferences.Where(r => r.Source == "sonovault").Select(r => r.ExternalId));
        factory.ResponseJson = """{"results":[{"id":10,"name":"Track label"}],"next_cursor":"more"}""";
        var search = await client.PostAsync("/api/v1/labels/t-label/enrichment/sonovault?byName=true", null);
        Assert.Equal(HttpStatusCode.OK, search.StatusCode);
        Assert.Equal("/v1/labels/search?name=Track%20label&limit=10", factory.LastUri!.PathAndQuery);
        var query = (await search.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("query");
        Assert.True(query.GetProperty("lookupByName").GetBoolean());
        Assert.Equal(2, query.GetProperty("externalReferences").GetArrayLength());
        factory.ResponseJson = """{"results":[{"id":11,"name":"Track label"}],"next_cursor":null}""";
        var next = await client.PostAsync("/api/v1/labels/t-label/enrichment/sonovault?byName=true&cursor=more", null);
        Assert.Equal(HttpStatusCode.OK, next.StatusCode);
        Assert.Contains("cursor=more", factory.LastUri!.Query);
        await ProblemAsync(await client.PostAsync("/api/v1/labels/t-label/enrichment/sonovault?byName=true&byName=false", null), 400, "validation_failed");
        var remove = new HttpRequestMessage(HttpMethod.Delete, "/api/v1/labels/t-label/enrichment/sonovault/identities/8");
        remove.Headers.IfMatch.Add(second.Headers.ETag!);
        Assert.Equal(HttpStatusCode.OK, (await client.SendAsync(remove)).StatusCode);
        label = (await client.GetFromJsonAsync<LabelResponse>("/api/v1/labels/t-label"))!;
        Assert.Equal("9", Assert.Single(label.ExternalReferences, r => r.Source == "sonovault").ExternalId);
    }

    [Fact]
    public async Task LabelSonoVaultIdentity_CanBeRemovedAndReplacedWithoutChangingOtherDetails()
    {
        await ImportSql(TrackFixture);
        await ImportSql("""
            INSERT INTO label_external_ref(label_id,source,external_id,is_primary)
            VALUES('t-label','sonovault','8',0),('t-label','beatport','100',1);
            """);
        var factory = new EnrichmentHttpFactory { ResponseJson = """{"id":9,"name":"New label"}""" };
        await using var app = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["CatalogApi:SonoVaultApiKey"] = "test-key" });
            builder.Services.AddSingleton<IHttpClientFactory>(factory);
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
        var original = await client.GetAsync("/api/v1/labels/t-label");
        var before = (await original.Content.ReadFromJsonAsync<LabelResponse>())!;
        async Task<HttpResponseMessage> Remove(string id, string tag)
        {
            var request = new HttpRequestMessage(HttpMethod.Delete, $"/api/v1/labels/t-label/enrichment/sonovault/identities/{id}");
            request.Headers.TryAddWithoutValidation("If-Match", tag);
            return await client.SendAsync(request);
        }
        var tag = original.Headers.ETag!.ToString();
        await ProblemAsync(await Remove("9", tag), 404, "enrichment_identity_not_found");
        var removed = await Remove("8", tag);
        Assert.Equal(HttpStatusCode.OK, removed.StatusCode);
        Assert.NotEqual(tag, removed.Headers.ETag!.ToString());
        Assert.Equal(0, factory.Count);
        await ProblemAsync(await Remove("8", tag), 412, "enrichment_state_changed");
        var after = (await client.GetFromJsonAsync<LabelResponse>("/api/v1/labels/t-label"))!;
        Assert.Equal(before.Name, after.Name);
        Assert.Equal(JsonSerializer.Serialize(before.Profile), JsonSerializer.Serialize(after.Profile));
        Assert.DoesNotContain(after.ExternalReferences, r => r.Source == "sonovault");
        Assert.Contains(after.ExternalReferences, r => r.Source == "beatport" && r.ExternalId == "100");
        Assert.Equal(1, await ImportCount("label_observation WHERE source='sonovault' AND external_id='8' AND decision='rejected'"));
        var accept = new HttpRequestMessage(HttpMethod.Post, "/api/v1/labels/t-label/enrichment/sonovault/accept")
            { Content = JsonContent.Create(new { candidateId = "9", confirmed = true }) };
        accept.Headers.IfMatch.Add(removed.Headers.ETag);
        Assert.Equal(HttpStatusCode.OK, (await client.SendAsync(accept)).StatusCode);
        var replaced = (await client.GetFromJsonAsync<LabelResponse>("/api/v1/labels/t-label"))!;
        Assert.Contains(replaced.ExternalReferences, r => r.Source == "sonovault" && r.ExternalId == "9");
        Assert.Equal(1, factory.Count);
    }

    [Fact]
    public async Task LabelSonoVaultAcceptance_PreservesManualDetailsAndRejectsStaleAndConflictingIdentities()
    {
        await ImportSql(TrackFixture);
        var factory = new EnrichmentHttpFactory { ResponseJson = """{"id":8,"name":"Provider label"}""" };
        await using var app = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["CatalogApi:SonoVaultApiKey"] = "test-key" });
            builder.Services.AddSingleton<IHttpClientFactory>(factory);
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
        var original = await client.GetAsync("/api/v1/labels/t-label");
        var before = (await original.Content.ReadFromJsonAsync<LabelResponse>())!;
        async Task<HttpResponseMessage> Accept(string label, string tag, string id = "8", bool confirmed = true)
        {
            var request = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/labels/{label}/enrichment/sonovault/accept")
                { Content = JsonContent.Create(new { candidateId = id, confirmed }) };
            request.Headers.TryAddWithoutValidation("If-Match", tag);
            return await client.SendAsync(request);
        }
        var tag = original.Headers.ETag!.ToString();
        await ProblemAsync(await Accept("t-label", tag, confirmed: false), 400, "enrichment_invalid_apply");
        var applied = await Accept("t-label", tag);
        Assert.Equal(HttpStatusCode.OK, applied.StatusCode);
        Assert.Equal("/v1/labels/8", factory.LastUri!.AbsolutePath);
        var after = (await client.GetFromJsonAsync<LabelResponse>("/api/v1/labels/t-label"))!;
        Assert.Equal(before.Name, after.Name);
        Assert.Equal(before.SortName, after.SortName);
        Assert.Equal(JsonSerializer.Serialize(before.Profile), JsonSerializer.Serialize(after.Profile));
        Assert.Contains(after.ExternalReferences, r => r.Source == "sonovault" && r.ExternalId == "8");
        Assert.Equal(1, await ImportCount("label_observation WHERE source='sonovault' AND decision='accepted'"));
        await ProblemAsync(await Accept("t-label", tag), 412, "enrichment_state_changed");
        var replay = await Accept("t-label", applied.Headers.ETag!.ToString());
        Assert.True((await replay.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("alreadyAccepted").GetBoolean());
        Assert.Equal(1, await ImportCount("label_observation WHERE source='sonovault' AND decision='accepted'"));

        await ImportSql("INSERT INTO label(label_id,name) VALUES('other-label','Other'),('placeholder-label','Not on Label')");
        var other = await client.GetAsync("/api/v1/labels/other-label");
        await ProblemAsync(await Accept("other-label", other.Headers.ETag!.ToString()), 409, "enrichment_identity_conflict");
        var placeholder = await client.GetAsync("/api/v1/labels/placeholder-label");
        await ProblemAsync(await Accept("placeholder-label", placeholder.Headers.ETag!.ToString()), 409, "enrichment_placeholder");
        Assert.Equal(1, await ImportCount("label_observation WHERE source='sonovault' AND decision='accepted'"));
    }

    [Theory]
    [InlineData(200, """{"id":9,"name":"Wrong label"}""", 502, "sonovault_invalid_response")]
    [InlineData(429, null, 429, "sonovault_rate_limited")]
    [InlineData(404, null, 409, "enrichment_candidate_unavailable")]
    public async Task LabelSonoVaultAcceptance_DoesNotSaveUnavailableOrInvalidCandidates(int status, string? json, int expected, string code)
    {
        await ImportSql(TrackFixture);
        var factory = new EnrichmentHttpFactory { Status = (HttpStatusCode)status, ResponseJson = json };
        await using var app = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["CatalogApi:SonoVaultApiKey"] = "test-key" });
            builder.Services.AddSingleton<IHttpClientFactory>(factory);
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
        var label = await client.GetAsync("/api/v1/labels/t-label");
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/labels/t-label/enrichment/sonovault/accept")
            { Content = JsonContent.Create(new { candidateId = "8", confirmed = true }) };
        request.Headers.IfMatch.Add(label.Headers.ETag!);
        await ProblemAsync(await client.SendAsync(request), expected, code);
        Assert.Equal(0, await ImportCount("label_observation WHERE source='sonovault'"));
        Assert.Equal(0, await ImportCount("label_external_ref WHERE source='sonovault'"));
    }

    [Fact]
    public async Task LabelSonoVaultAcceptance_RejectsNumericallyEquivalentIdentityOwnedByAnotherLabel()
    {
        await ImportSql(TrackFixture);
        await ImportSql("""
            INSERT INTO label(label_id,name) VALUES('other-label','Other');
            INSERT INTO label_external_ref(label_id,source,external_id,is_primary) VALUES('other-label','sonovault','008',0);
            """);
        var factory = new EnrichmentHttpFactory { ResponseJson = """{"id":8,"name":"Provider label"}""" };
        await using var app = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["CatalogApi:SonoVaultApiKey"] = "test-key" });
            builder.Services.AddSingleton<IHttpClientFactory>(factory);
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
        var label = await client.GetAsync("/api/v1/labels/t-label");
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/labels/t-label/enrichment/sonovault/accept")
            { Content = JsonContent.Create(new { candidateId = "8", confirmed = true }) };
        request.Headers.IfMatch.Add(label.Headers.ETag!);
        await ProblemAsync(await client.SendAsync(request), 409, "enrichment_identity_conflict");
        Assert.Equal(0, await ImportCount("label_observation WHERE source='sonovault'"));
    }

    [Fact]
    public async Task RecordingEnrichment_MissingConfigurationIsExplicitAndNoMatchIsSuccessful()
    {
        await ImportSql(TrackFixture);
        var factory = new EnrichmentHttpFactory { Status = HttpStatusCode.NotFound };
        await using var app = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["CatalogApi:SonoVaultApiKey"] = "" });
            builder.Services.AddSingleton<IHttpClientFactory>(factory);
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
        var failed = await client.PostAsync("/api/v1/recordings/t-shared/enrichment/sonovault", null);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, failed.StatusCode);
        Assert.Equal("sonovault_not_configured", (await failed.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        Assert.Equal(0, factory.Count);
        await using var configured = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["CatalogApi:SonoVaultApiKey"] = "test-key" });
            builder.Services.AddSingleton<IHttpClientFactory>(factory);
        });
        await configured.StartAsync();
        using var configuredClient = configured.GetTestClient();
        configuredClient.DefaultRequestHeaders.Authorization = client.DefaultRequestHeaders.Authorization;
        var response = await configuredClient.PostAsync("/api/v1/recordings/t-shared/enrichment/sonovault", null);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(0, (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("candidates").GetArrayLength());
        Assert.Equal(1, factory.Count);
    }

    [Fact]
    public async Task RecordingEnrichment_UsesCatalogSnapshotAndDoesNotWrite()
    {
        await ImportSql(TrackFixture);
        var factory = new EnrichmentHttpFactory();
        await using var app = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["CatalogApi:SonoVaultApiKey"] = "test-provider-key" });
            builder.Services.AddSingleton<IHttpClientFactory>(factory);
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
        var before = await ImportCount("catalog_foundation_revision");
        var response = await client.PostAsync("/api/v1/recordings/t-shared/enrichment/sonovault", null);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl!.NoStore);
        var lookup = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("t-shared", lookup.GetProperty("query").GetProperty("catalogId").GetString());
        Assert.Equal("Original Mix", lookup.GetProperty("query").GetProperty("mixName").GetString());
        Assert.Equal("Zed Primary", lookup.GetProperty("query").GetProperty("artistNames")[0].GetString());
        Assert.Equal("Isrc", lookup.GetProperty("candidates")[0].GetProperty("match").GetProperty("basis").GetString());
        Assert.Equal("/v1/tracks/isrc/GBTRK0000001", factory.Uris[0].AbsolutePath);
        Assert.Equal(before, await ImportCount("catalog_foundation_revision"));
        Assert.Equal(2, factory.Count);

        var missing = await client.PostAsync("/api/v1/recordings/missing/enrichment/sonovault", null);
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        using var anonymous = app.GetTestClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.PostAsync("/api/v1/recordings/t-shared/enrichment/sonovault", null)).StatusCode);
        Assert.Equal(2, factory.Count);
    }

    [Theory]
    [InlineData(401, 503, "sonovault_authentication_failed")]
    [InlineData(429, 429, "sonovault_rate_limited")]
    [InlineData(500, 502, "sonovault_upstream_failed")]
    public async Task RecordingEnrichment_ProviderFailureIsSafeAndDoesNotLogOutCatalog(int upstream, int expected, string code)
    {
        await ImportSql(TrackFixture);
        var factory = new EnrichmentHttpFactory { Status = (HttpStatusCode)upstream };
        await using var app = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["CatalogApi:SonoVaultApiKey"] = "test-provider-key" });
            builder.Services.AddSingleton<IHttpClientFactory>(factory);
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
        var response = await client.PostAsync("/api/v1/recordings/t-shared/enrichment/sonovault", null);
        Assert.Equal(expected, (int)response.StatusCode);
        var problem = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(code, problem.GetProperty("code").GetString());
        Assert.DoesNotContain("test-provider-key", problem.GetRawText());
        Assert.DoesNotContain("private upstream", problem.GetRawText());
        Assert.Equal(1, factory.Count);
    }

    private sealed class EnrichmentHttpFactory : IHttpClientFactory
    {
        public HttpStatusCode Status { get; init; } = HttpStatusCode.OK;
        public string? ResponseJson { get; set; }
        public string LinksJson { get; set; } = """{"track_id":7,"links":[]}""";
        public List<Uri> Uris { get; } = [];
        public Func<Task>? BeforeResponseAsync { get; init; }
        public Uri? LastUri { get; set; }
        public int Count { get; set; }
        public HttpClient CreateClient(string name) => new(new Handler(this));
        private sealed class Handler(EnrichmentHttpFactory factory) : HttpMessageHandler
        {
            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            {
                factory.LastUri = request.RequestUri;
                factory.Uris.Add(request.RequestUri!);
                factory.Count++;
                if (factory.BeforeResponseAsync is { } before) await before();
                return new HttpResponseMessage(factory.Status)
                {
                    Content = new StringContent(factory.Status == HttpStatusCode.OK
                        ? request.RequestUri!.AbsolutePath == "/v1/tracks/links" ? factory.LinksJson
                        : factory.ResponseJson ?? (request.RequestUri!.AbsolutePath.Contains("/tracks") ? """
                        {"id":7,"title":"Shared tune","isrc":"GBTRK0000001","genre":["House"],"bpm":124,"artists":[]}
                        """ : """{"results":[{"id":8,"name":"Zed Primary","country":"United Kingdom","formation_year":1980}],"next_cursor":null}""")
                        : """{"detail":"private upstream"}""", Encoding.UTF8, "application/json")
                };
            }

        }
    }

    [Theory]
    [InlineData("artists", "t-primary", "Zed Primary")]
    [InlineData("labels", "t-label", "Track label")]
    public async Task NamedEntityEnrichment_UsesPublicSnapshotAuthenticatesAndDoesNotWrite(string resource, string id, string name)
    {
        await ImportSql(TrackFixture);
        var factory = new EnrichmentHttpFactory();
        await using var app = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["CatalogApi:SonoVaultApiKey"] = "test-key" });
            builder.Services.AddSingleton<IHttpClientFactory>(factory);
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
        var before = await ImportCount("catalog_foundation_revision");
        var entityBefore = await client.GetStringAsync($"/api/v1/{resource}/{id}");
        var response = await client.PostAsync($"/api/v1/{resource}/{id}/enrichment/sonovault", null);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl!.NoStore);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>();
        var query = result.GetProperty("query");
        Assert.Equal(id, query.GetProperty("catalogId").GetString());
        Assert.Equal(name, query.GetProperty("name").GetString());
        Assert.False(string.IsNullOrWhiteSpace(query.GetProperty("catalogVersion").GetString()));
        Assert.False(query.TryGetProperty("notes", out _));
        Assert.False(query.TryGetProperty("profile", out _));
        Assert.Equal($"/v1/{resource}/search", factory.LastUri!.AbsolutePath);
        Assert.Contains("limit=10", factory.LastUri.Query);
        Assert.Equal(entityBefore, await client.GetStringAsync($"/api/v1/{resource}/{id}"));
        Assert.Equal(before, await ImportCount("catalog_foundation_revision"));
        Assert.Equal(HttpStatusCode.NotFound, (await client.PostAsync($"/api/v1/{resource}/missing/enrichment/sonovault", null)).StatusCode);
        using var anonymous = app.GetTestClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.PostAsync($"/api/v1/{resource}/{id}/enrichment/sonovault", null)).StatusCode);
        Assert.Equal(1, factory.Count);
    }

    [Fact]
    public async Task ReleaseEnrichment_UsesReleasePrimaryCreditsAndLabelsWithoutWrites()
    {
        await ImportSql(TrackFixture);
        await ImportSql("""
            INSERT INTO release_artist_credit(credit_id,release_id,artist_id,role,position,credit_name)
            VALUES('enrich-primary','t-new','t-primary','primary',1,'Zed Primary'),
                  ('enrich-remixer','t-new','t-remix','remixer',2,'Remixer Person');
            """);
        var factory = new EnrichmentHttpFactory
        { ResponseJson = """{"results":[{"id":8,"title":"New release","artist":{"id":42,"name":"Zed Primary"},"label":{"id":1,"name":"Track label"}}],"next_cursor":null}""" };
        await using var app = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["CatalogApi:SonoVaultApiKey"] = "test-key" });
            builder.Services.AddSingleton<IHttpClientFactory>(factory);
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
        var before = await client.GetStringAsync("/api/v1/releases/t-new");
        var revisions = await ImportCount("catalog_foundation_revision");
        var response = await client.PostAsync("/api/v1/releases/t-new/enrichment/sonovault", null);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>();
        var query = result.GetProperty("query");
        Assert.Equal("t-new", query.GetProperty("catalogId").GetString());
        Assert.Equal("Zed Primary", Assert.Single(query.GetProperty("artistNames").EnumerateArray()).GetString());
        Assert.Equal("Track label", query.GetProperty("labelNames")[0].GetString());
        Assert.Equal("2024-06-01", query.GetProperty("catalogPublishDate").GetString());
        Assert.Equal("/v1/releases/search", factory.LastUri!.AbsolutePath);
        Assert.Contains("artist=Zed%20Primary", factory.LastUri.Query);
        Assert.True(response.Headers.CacheControl!.NoStore);
        Assert.Equal(before, await client.GetStringAsync("/api/v1/releases/t-new"));
        Assert.Equal(revisions, await ImportCount("catalog_foundation_revision"));
        Assert.Equal(HttpStatusCode.NotFound, (await client.PostAsync("/api/v1/releases/missing/enrichment/sonovault", null)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsync("/api/v1/releases/t-new/enrichment/sonovault/candidates/bad?editionId=12", null)).StatusCode);
        using var anonymous = app.GetTestClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.PostAsync("/api/v1/releases/t-new/enrichment/sonovault", null)).StatusCode);
        Assert.Equal(1, factory.Count);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("12")]
    public async Task ReleaseEnrichment_ExplicitCandidateDetailsAndEditionAreReadOnly(string? editionId)
    {
        await ImportSql(TrackFixture);
        var json = """
            {"id":8,"title":"New release","edition":null,"editions":[{"id":12,"source":"discogs","external_id":"99","track_count":0}],"tracks":[]}
            """;
        var factory = new EnrichmentHttpFactory { ResponseJson = editionId is null ? json : json.Replace("\"edition\":null", "\"edition\":12") };
        await using var app = Build(builder =>
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["CatalogApi:SonoVaultApiKey"] = "test-key" });
            builder.Services.AddSingleton<IHttpClientFactory>(factory);
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
        var revisions = await ImportCount("catalog_foundation_revision");
        var response = await client.PostAsync("/api/v1/releases/t-new/enrichment/sonovault/candidates/8" +
            (editionId is null ? "" : "?editionId=12"), null);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("/v1/releases/8" + (editionId is null ? "" : "?edition=12"), factory.LastUri!.PathAndQuery);
        Assert.Equal(revisions, await ImportCount("catalog_foundation_revision"));
        using var anonymous = app.GetTestClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.PostAsync("/api/v1/releases/t-new/enrichment/sonovault/candidates/8", null)).StatusCode);
        Assert.Equal(1, factory.Count);
    }
}
