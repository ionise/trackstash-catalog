using System.Net;
using System.Text;
using System.Text.Json;
using TrackStash.Catalog.Application;

namespace TrackStash.Catalog.Tests;

public sealed class SonoVaultEnrichmentProviderTests
{
    [Fact]
    public async Task Request_gate_spaces_calls_and_cancelled_wait_does_not_block_following_calls()
    {
        var gate = new SonoVaultRequestGate();
        await gate.WaitAsync(CancellationToken.None);
        var elapsed = System.Diagnostics.Stopwatch.StartNew();
        using var cancellation = new CancellationTokenSource();
        var cancelled = gate.WaitAsync(cancellation.Token);
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(async () => await cancelled);
        await gate.WaitAsync(CancellationToken.None);
        Assert.True(elapsed.Elapsed >= TimeSpan.FromSeconds(1));
    }

    private const string Track = """
        {"id":7,"title":"Example","isrc":"GBTEST000001","bpm":123.45,"duration":240,
         "key_alphanumeric":"10B","genre":["House"],"releases":[{"label":{"name":"Not a recording label"}}],
         "artists":[{"id":42,"name":"Act","is_primary":true},{"id":43,"name":"Remixer","is_remixer":true}]}
        """;
    [Fact]
    public async Task Beatport_track_evidence_reports_artists_and_representative_release_without_assigning_identities()
    {
        var track = Track.Replace("""{"label":{"name":"Not a recording label"}}""",
            """{"id":8,"title":"Example EP","label":{"id":3,"name":"Label"}}""");
        var handler = new Handler(_ => new(HttpStatusCode.OK) { Content = Json(track) })
        {
            LinksRespond = request =>
            {
                Assert.Equal("/v1/tracks/links?beatport_id=123", request.RequestUri!.PathAndQuery);
                return new(HttpStatusCode.OK) { Content = Json("""
                    {"track_id":7,"links":[{"source":"beatport","external_id":"123","url":"https://www.beatport.com/track/-/123"}]}
                    """) };
            }
        };
        using var http = new HttpClient(handler);
        var result = await new SonoVaultEnrichmentProvider(http, "test-key").FindByBeatportAsync("123");
        Assert.True(result.BeatportIdConfirmed);
        Assert.Equal("7", result.SonoVaultTrackId);
        Assert.Equal("GBTEST000001", result.Isrc);
        Assert.Contains(result.Artists, credit => credit.Name == "Act" && credit.Reference!.ExternalId == "42");
        Assert.Equal(new SonoVaultTrackRelease("8", "Example EP", "3", "Label"), Assert.Single(result.Releases));
        Assert.Equal(2, handler.Count);
    }

    [Fact]
    public async Task Beatport_track_mismatch_returns_warning_without_fetching_track()
    {
        var handler = new Handler(_ => throw new InvalidOperationException("Must not fetch track"))
        {
            LinksRespond = _ => new(HttpStatusCode.OK) { Content = Json("""
                {"track_id":7,"links":[{"source":"beatport","external_id":"124","url":"https://www.beatport.com/track/-/124"}]}
                """) }
        };
        using var http = new HttpClient(handler);
        var result = await new SonoVaultEnrichmentProvider(http, "test-key").FindByBeatportAsync("123");
        Assert.False(result.BeatportIdConfirmed);
        Assert.Empty(result.Artists);
        Assert.Contains(result.Warnings, warning => warning.Contains("requested Beatport ID"));
        Assert.Equal(1, handler.Count);
    }

    [Fact]
    public async Task Beatport_track_lookup_stops_on_quota_error()
    {
        var handler = new Handler(_ => throw new InvalidOperationException("Must not fetch track"))
        { LinksRespond = _ => new(HttpStatusCode.TooManyRequests) };
        using var http = new HttpClient(handler);
        var error = await Assert.ThrowsAsync<SonoVaultLookupException>(() =>
            new SonoVaultEnrichmentProvider(http, "test-key").FindByBeatportAsync("123"));
        Assert.Equal("rate_limited", error.Code);
        Assert.Equal(1, handler.Count);
    }
    [Fact]
    public async Task Selected_track_fetches_authenticated_links_and_preserves_their_reported_urls_without_accepting_ids()
    {
        var handler = new Handler(_ => new(HttpStatusCode.OK) { Content = Json(Track) })
        {
            LinksRespond = request =>
            {
                Assert.Equal("test-key", request.Headers.GetValues("x-api-key").Single());
                Assert.Equal("/v1/tracks/links?id=7", request.RequestUri!.PathAndQuery);
                return new(HttpStatusCode.OK) { Content = Json("""
                    {"track_id":7,"links":[
                    {"source":"spotify","external_id":"abc","url":"https://open.spotify.com/track/abc"},
                    {"source":"spotify","external_id":"abc","url":"https://open.spotify.com/track/abc"},
                    {"source":"discogs","external_id":"2844-A","url":"https://www.discogs.com/release/2844"}]}
                    """) };
            }
        };
        using var http = new HttpClient(handler);
        var candidate = Assert.Single((await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(
            Query() with { LookupCandidateId = "7" })).Candidates);
        Assert.Equal(2, candidate.Metadata.ExternalLinks!.Count);
        Assert.Equal("2844-A", candidate.Metadata.ExternalLinks[1].ExternalId);
        Assert.Equal("sonovault", Assert.Single(candidate.Metadata.ExternalReferences!).Source);
        Assert.Contains(candidate.Evidence, evidence => evidence.Field == EnrichmentField.ExternalLinks);
        Assert.Equal(2, handler.Count);
    }

    [Theory]
    [InlineData("""{"track_id":8,"links":[]}""")]
    [InlineData("""{"track_id":7,"links":[{"source":"spotify","external_id":"abc","url":"javascript:alert(1)"}]}""")]
    [InlineData("""{"track_id":7,"links":[{"source":"spotify","external_id":"abc","url":"https://spotify.com.example.test/track/abc"}]}""")]
    [InlineData("""{"track_id":7,"links":[{"source":"spotify","external_id":"abc","url":"https://user:pass@open.spotify.com/track/abc"}]}""")]
    public async Task Invalid_platform_links_fail_explicitly(string json)
    {
        var handler = new Handler(_ => new(HttpStatusCode.OK) { Content = Json(Track) })
        { LinksRespond = _ => new(HttpStatusCode.OK) { Content = Json(json) } };
        using var http = new HttpClient(handler);
        var error = await Assert.ThrowsAsync<SonoVaultLookupException>(() =>
            new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query()).AsTask());
        Assert.Equal("invalid_response", error.Code);
        Assert.Equal(2, handler.Count);
    }

    [Fact]
    public async Task Platform_link_quota_failure_is_not_silently_ignored_or_retried()
    {
        var handler = new Handler(_ => new(HttpStatusCode.OK) { Content = Json(Track) })
        { LinksRespond = _ => new(HttpStatusCode.TooManyRequests) };
        using var http = new HttpClient(handler);
        var error = await Assert.ThrowsAsync<SonoVaultLookupException>(() =>
            new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query()).AsTask());
        Assert.Equal("rate_limited", error.Code);
        Assert.Equal(2, handler.Count);
    }

    [Fact]
    public async Task Release_links_distinguish_editions_from_release_groups_without_track_link_fanout()
    {
        var json = ReleaseResponse.Replace("edition-mbid", "12345678-1234-1234-1234-123456789012")
            .Replace("group-mbid", "87654321-1234-1234-1234-123456789012");
        var handler = new Handler(_ => new(HttpStatusCode.OK) { Content = Json(json) });
        using var http = new HttpClient(handler);
        var candidate = Assert.Single((await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(
            Query() with { EntityKind = EnrichmentEntityKind.Release, LookupCandidateId = "8" })).Candidates);
        Assert.Equal(["https://www.discogs.com/release/99",
            "https://musicbrainz.org/release/12345678-1234-1234-1234-123456789012",
            "https://musicbrainz.org/release-group/87654321-1234-1234-1234-123456789012"],
            candidate.Metadata.ExternalLinks!.Select(link => link.Url).ToArray());
        Assert.Single(candidate.Metadata.ExternalReferences!);
        Assert.Equal(1, handler.Count);
    }
    private static EnrichmentQuery Query(string? isrc = "GBTEST000001") => new(
        EnrichmentEntityKind.Recording, "recording-1", "version-1", "Example", null, ["Act"],
        isrc, null, null, null, null, []);

    private const string ReleaseResponse = """
        {"id":8,"title":"Example","artist":{"id":42,"name":"Act"},"label":{"id":3,"name":"Known Label"},
         "release_date":"2020-01-01","musicbrainz_release_ids":["edition-mbid"],"musicbrainz_release_group_ids":["group-mbid"],
         "edition":null,"editions":[{"id":12,"source":"discogs","external_id":"99","title":"Example deluxe",
           "format":"digital","release_date":"2024-01-01","date_precision":"year","catalog_no":"ABC1","barcode":"123",
           "label":{"id":3,"name":"Known Label"},"track_count":2}],
         "tracks":[{"id":7,"title":"Example (Remix)","isrc":"GBTEST000001","disc_number":1,"track_number":2,
           "artists":[{"id":42,"name":"Act","is_primary":true}]}]}
        """;

    [Fact]
    public async Task Recording_reports_representative_release_without_assigning_release_identity()
    {
        var json = Track.Replace("""{"label":{"name":"Not a recording label"}}""",
            """{"id":8,"title":"Representative Release","label":{"name":"Label"}}""");
        var handler = new Handler(_ => new(HttpStatusCode.OK) { Content = Json(json) });
        using var http = new HttpClient(handler);
        var candidate = Assert.Single((await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query())).Candidates);
        Assert.Equal(new EnrichmentReportedRelease("sonovault", "8", "Representative Release"), candidate.ReportedRelease);
        Assert.DoesNotContain(candidate.Metadata.ExternalReferences!, reference => reference.ExternalId == "8");
    }

    [Theory]
    [InlineData("""[{"id":8,"title":"First"},{"id":9,"title":"Second"}]""")]
    [InlineData("""[{"id":8,"title":"First"},{"label":{"name":"Unknown"}}]""")]
    public async Task Recording_does_not_choose_one_of_multiple_reported_releases(string releases)
    {
        var json = Track.Replace("""[{"label":{"name":"Not a recording label"}}]""", releases);
        using var http = new HttpClient(new Handler(_ => new(HttpStatusCode.OK) { Content = Json(json) }));
        var result = await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query());
        Assert.Null(Assert.Single(result.Candidates).ReportedRelease);
        Assert.Contains(result.Warnings, warning => warning.Contains("multiple Releases"));
    }

    [Fact]
    public async Task Candidate_without_reported_release_preserves_older_serialized_shape()
    {
        using var http = new HttpClient(new Handler(_ => new(HttpStatusCode.OK) { Content = Json(Track) }));
        var candidate = Assert.Single((await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query())).Candidates);
        var json = JsonSerializer.Serialize(candidate);
        Assert.DoesNotContain("ReportedRelease", json);
        var restored = JsonSerializer.Deserialize<EnrichmentCandidate>(json)!;
        Assert.Null(restored.ReportedRelease);
        Assert.Equal(json, JsonSerializer.Serialize(restored));
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(false, false)]
    [InlineData(true, true)]
    public async Task Release_search_uses_title_and_optional_artist_then_ranks_known_conflicts_without_dropping_candidates(bool hasArtist, bool wrongArtist)
    {
        var wrong = wrongArtist ? ReleaseResponse.Replace("\"name\":\"Act\"", "\"name\":\"Other Act\"")
            : ReleaseResponse.Replace("\"Known Label\"", "\"Other Label\"");
        var handler = new Handler(_ => new(HttpStatusCode.OK)
        {
            Content = Json($$"""{"results":[{{wrong}},{{ReleaseResponse.Replace("\"id\":8", "\"id\":9")}}],"next_cursor":null}""")
        });
        using var http = new HttpClient(handler);
        var provider = new SonoVaultEnrichmentProvider(http, "test-key");
        var result = await provider.FindAsync(Query() with
        { EntityKind = EnrichmentEntityKind.Release, Name = "Example", ArtistNames = hasArtist ? ["Act"] : [], LabelNames = ["Known Label"] });
        Assert.Contains(EnrichmentEntityKind.Release, provider.Descriptor.SupportedEntityKinds);
        Assert.Equal("/v1/releases/search", handler.Uri!.AbsolutePath);
        Assert.Contains("title=Example&limit=10", handler.Uri.Query);
        Assert.Equal(hasArtist, handler.Uri.Query.Contains("&artist=Act"));
        Assert.DoesNotContain("label", handler.Uri.Query);
        Assert.Equal(2, result.Candidates.Count);
        Assert.Equal("9", result.Candidates[0].CandidateId);
        Assert.Empty(result.Candidates[0].Match.Conflicts);
        Assert.Contains(result.Candidates[1].Match.Conflicts, c => c.Contains(wrongArtist ? "primary Artist differs" : "Label differs"));
        Assert.Equal(1, handler.Count);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("12")]
    public async Task Release_details_preserve_editions_dates_and_tracklist_without_accepting_group_ids(string? editionId)
    {
        var json = editionId is null ? ReleaseResponse : ReleaseResponse.Replace("\"edition\":null", "\"edition\":12");
        var handler = new Handler(_ => new(HttpStatusCode.OK) { Content = Json(json) });
        using var http = new HttpClient(handler);
        var query = Query() with { EntityKind = EnrichmentEntityKind.Release, LookupCandidateId = "8", LookupEditionId = editionId,
            LabelNames = ["Known Label"], CatalogNumber = "ABC1" };
        var candidate = Assert.Single((await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(query)).Candidates);
        Assert.Equal("/v1/releases/8" + (editionId is null ? "" : "?edition=12"), handler.Uri!.PathAndQuery);
        Assert.Equal(editionId, candidate.EditionId);
        Assert.Null(candidate.Metadata.ReleaseDate);
        Assert.Equal(editionId is null ? null : "ABC1", candidate.Metadata.CatalogNumber);
        var details = candidate.Metadata.ReleaseDetails!;
        Assert.Equal("2020-01-01", details.ReportedReleaseDate);
        Assert.Equal("year", Assert.Single(details.Editions).DatePrecision);
        Assert.Equal("3", details.Editions[0].LabelId);
        Assert.Equal(["edition-mbid"], details.MusicBrainzReleaseIds);
        Assert.Equal(["group-mbid"], details.MusicBrainzReleaseGroupIds);
        Assert.Single(candidate.Metadata.ExternalReferences!);
        Assert.Equal("Example (Remix)", Assert.Single(details.Tracks).Title);
        Assert.Equal(2, details.Tracks[0].TrackNumber);
        Assert.All(candidate.Evidence, e => Assert.Equal("sonovault", e.Source));
        Assert.Equal(1, handler.Count);
    }

    [Theory]
    [InlineData("2", "reports 2 tracks but returned 1")]
    [InlineData("null", "does not report a track count")]
    public async Task Release_edition_warns_when_tracklist_completeness_is_unverified(string count, string warning)
    {
        var json = ReleaseResponse.Replace("\"edition\":null", "\"edition\":12").Replace("\"track_count\":2", $"\"track_count\":{count}");
        using var http = new HttpClient(new Handler(_ => new(HttpStatusCode.OK) { Content = Json(json) }));
        var result = await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query() with
        { EntityKind = EnrichmentEntityKind.Release, LookupCandidateId = "8", LookupEditionId = "12" });
        Assert.Contains(result.Warnings, item => item.Contains(warning));
    }

    [Fact]
    public async Task Release_edition_with_matching_track_count_does_not_report_incomplete_tracklist()
    {
        var json = ReleaseResponse.Replace("\"edition\":null", "\"edition\":12").Replace("\"track_count\":2", "\"track_count\":1");
        using var http = new HttpClient(new Handler(_ => new(HttpStatusCode.OK) { Content = Json(json) }));
        var result = await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query() with
        { EntityKind = EnrichmentEntityKind.Release, LookupCandidateId = "8", LookupEditionId = "12" });
        Assert.DoesNotContain(result.Warnings, item => item.Contains("tracklist is incomplete") || item.Contains("track count"));
    }

    [Theory]
    [InlineData("8", null)]
    [InlineData("8", "12")]
    public async Task Release_candidate_and_edition_mismatch_fail_explicitly(string candidateId, string? editionId)
    {
        var json = editionId is null ? ReleaseResponse.Replace("\"id\":8", "\"id\":9") : ReleaseResponse;
        var handler = new Handler(_ => new(HttpStatusCode.OK) { Content = Json(json) });
        using var http = new HttpClient(handler);
        var failure = await Assert.ThrowsAsync<SonoVaultLookupException>(() =>
            new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query() with
            { EntityKind = EnrichmentEntityKind.Release, LookupCandidateId = candidateId, LookupEditionId = editionId }).AsTask());
        Assert.Equal("invalid_response", failure.Code);
    }

    [Theory]
    [InlineData("bad", null)]
    [InlineData("8", "0")]
    [InlineData(null, "12")]
    public async Task Invalid_release_selection_does_not_use_quota(string? candidateId, string? editionId)
    {
        var handler = new Handler(_ => throw new InvalidOperationException("Must not send"));
        using var http = new HttpClient(handler);
        await Assert.ThrowsAsync<ArgumentException>(() => new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query() with
        { EntityKind = EnrichmentEntityKind.Release, LookupCandidateId = candidateId, LookupEditionId = editionId }).AsTask());
        Assert.Equal(0, handler.Count);
    }

    [Fact]
    public async Task Isrc_lookup_maps_typed_evidence_without_inventing_release_or_analysis_provenance()
    {
        var handler = new Handler(_ => new(HttpStatusCode.OK) { Content = Json(Track) });
        using var http = new HttpClient(handler);
        var result = await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query());
        Assert.Equal("https://api.sonovault.now/v1/tracks/isrc/GBTEST000001", handler.Uris[0].AbsoluteUri);
        Assert.Equal("/v1/tracks/links?id=7", handler.Uri?.PathAndQuery);
        Assert.Equal(2, handler.Count);
        Assert.Equal("test-key", handler.Key);
        var candidate = Assert.Single(result.Candidates);
        Assert.Equal(EnrichmentMatchBasis.Isrc, candidate.Match.Basis);
        Assert.Equal(123.45m, candidate.Metadata.Bpm);
        Assert.Equal(new EnrichmentMusicalKey("10B", "Camelot"), candidate.Metadata.MusicalKey);
        Assert.Null(candidate.Metadata.DurationMs);
        Assert.Null(candidate.Metadata.LabelName);
        Assert.Null(candidate.Metadata.ReleaseDate);
        Assert.Equal("remixer", candidate.Metadata.Credits![1].Role);
        Assert.All(candidate.Evidence, evidence => Assert.Equal("sonovault", evidence.Source));
        Assert.Equal("version-1", result.Query.CatalogVersion);
    }

    [Fact]
    public async Task Search_fetches_only_one_page_and_preserves_version_conflicts()
    {
        var handler = new Handler(_ => new(HttpStatusCode.OK) { Content = Json($$"""{"results":[{{Track}}],"next_cursor":"more"}""") });
        using var http = new HttpClient(handler);
        var query = Query(null) with { Name = "A & B", MixName = "Dub" };
        var result = await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(query);
        Assert.Contains("title=A%20%26%20B%20%28Dub%29", handler.Uri!.AbsoluteUri);
        Assert.Contains("limit=10", handler.Uri.AbsoluteUri);
        Assert.Single(result.Candidates);
        Assert.NotEmpty(result.Candidates[0].Match.Conflicts);
        Assert.Contains(result.Warnings, w => w.Contains("first page"));
        Assert.Equal(1, handler.Count);
        Assert.Null(result.Candidates[0].Metadata.ExternalLinks);
    }

    [Fact]
    public async Task Provider_reference_takes_precedence_over_isrc()
    {
        var handler = new Handler(_ => new(HttpStatusCode.OK) { Content = Json(Track) });
        using var http = new HttpClient(handler);
        var result = await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(
            Query() with { ExternalReferences = [new("sonovault", "7")] });
        Assert.Equal("/v1/tracks/7", handler.Uris[0].AbsolutePath);
        Assert.Equal("/v1/tracks/links?id=7", handler.Uri!.PathAndQuery);
        Assert.Equal(EnrichmentMatchBasis.ExternalReference, result.Candidates[0].Match.Basis);
    }

    [Theory]
    [InlineData("""["House"]""", """["Progressive House"]""")]
    [InlineData("""["House","Electronic"]""", """["Progressive House","Melodic House"]""")]
    [InlineData("[]", "[]")]
    public async Task Genre_and_subgenre_arrays_are_preserved_with_separate_evidence(string genres, string subgenres)
    {
        var json = Track.Replace("\"genre\":[\"House\"]", $"\"genre\":{genres},\"subgenre\":{subgenres}");
        var handler = new Handler(_ => new(HttpStatusCode.OK) { Content = Json(json) });
        using var http = new HttpClient(handler);
        var result = await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query());
        var candidate = Assert.Single(result.Candidates);
        var expectedGenres = System.Text.Json.JsonSerializer.Deserialize<string[]>(genres)!;
        var expectedSubgenres = System.Text.Json.JsonSerializer.Deserialize<string[]>(subgenres)!;
        Assert.Equal(expectedGenres, candidate.Metadata.Genres);
        Assert.Equal(expectedSubgenres, candidate.Metadata.Subgenres);
        Assert.Equal(expectedGenres.Length == 1 ? expectedGenres[0] : null, candidate.Metadata.Genre);
        Assert.Equal(expectedGenres.Length > 0, candidate.Evidence.Any(e => e.Field == EnrichmentField.Genre));
        Assert.Equal(expectedSubgenres.Length > 0, candidate.Evidence.Any(e => e.Field == EnrichmentField.Subgenre));
        Assert.DoesNotContain(result.Warnings, warning => warning.Contains("exactly one genre"));
    }

    [Theory]
    [InlineData(EnrichmentEntityKind.Artist, "artists")]
    [InlineData(EnrichmentEntityKind.Label, "labels")]
    public async Task Named_entity_search_is_bounded_preserves_candidates_and_uses_name(EnrichmentEntityKind kind, string resource)
    {
        var handler = new Handler(_ => new(HttpStatusCode.OK)
        {
            Content = Json("""{"results":[{"id":8,"name":"A & B"},{"id":9,"name":"Different"}],"next_cursor":"more"}""")
        });
        using var http = new HttpClient(handler);
        var provider = new SonoVaultEnrichmentProvider(http, "test-key");
        var result = await provider.FindAsync(Query() with { EntityKind = kind, Name = "A & B" });
        Assert.Contains(kind, provider.Descriptor.SupportedEntityKinds);
        Assert.Equal($"/v1/{resource}/search?name=A%20%26%20B&limit=10", handler.Uri!.PathAndQuery);
        Assert.Equal(2, result.Candidates.Count);
        Assert.All(result.Candidates, c => Assert.Equal(kind, c.EntityKind));
        Assert.Empty(result.Candidates[0].Match.Conflicts);
        Assert.NotEmpty(result.Candidates[1].Match.Conflicts);
        Assert.Contains(result.Warnings, w => w.Contains("first page"));
        Assert.DoesNotContain(result.Warnings, w => w.Contains("Mix names"));
        Assert.Equal(1, handler.Count);
    }

    [Fact]
    public async Task Label_search_cursor_fetches_one_explicit_page_and_exposes_the_next_cursor()
    {
        var handler = new Handler(_ => new(HttpStatusCode.OK)
        {
            Content = Json("""{"results":[{"id":12,"name":"4LIFE RECORDS"}],"next_cursor":"next/+="}""")
        });
        using var http = new HttpClient(handler);
        var result = await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(
            Query() with { EntityKind = EnrichmentEntityKind.Label, Name = "4LIFE RECORDS", ExternalReferences = [], LookupCursor = "first/+=" });
        Assert.Equal("/v1/labels/search?name=4LIFE%20RECORDS&limit=10&cursor=first%2F%2B%3D", handler.Uri!.PathAndQuery);
        Assert.Equal("next/+=" , result.NextCursor);
        Assert.Equal("12", Assert.Single(result.Candidates).CandidateId);
        Assert.Equal(1, handler.Count);
    }

    [Fact]
    public async Task Repeated_label_cursor_is_an_explicit_provider_failure()
    {
        var handler = new Handler(_ => new(HttpStatusCode.OK)
            { Content = Json("""{"results":[],"next_cursor":"repeat"}""") });
        using var http = new HttpClient(handler);
        var error = await Assert.ThrowsAsync<SonoVaultLookupException>(() =>
            new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(
                Query() with { EntityKind = EnrichmentEntityKind.Label, Name = "Label", ExternalReferences = [], LookupCursor = "repeat" }).AsTask());
        Assert.Equal("invalid_response", error.Code);
        Assert.Equal(1, handler.Count);
    }

    [Fact]
    public async Task Label_release_page_exposes_reported_release_and_label_identity_without_writes_or_fanout()
    {
        var handler = new Handler(_ => new(HttpStatusCode.OK)
        {
            Content = Json("""{"results":[{"id":99,"title":"Release","label":{"id":8,"name":"Label"}}],"next_cursor":"next"}""")
        });
        using var http = new HttpClient(handler);
        var page = await new SonoVaultEnrichmentProvider(http, "test-key").GetLabelReleasesAsync("8", "before/+", CancellationToken.None);
        Assert.Equal("/v1/labels/8/releases?limit=25&cursor=before%2F%2B", handler.Uri!.PathAndQuery);
        Assert.Equal("next", page.NextCursor);
        Assert.Equal(new SonoVaultLabelRelease("99", "Release", "8"), Assert.Single(page.Items));
        Assert.Equal(1, handler.Count);
    }

    [Fact]
    public async Task Label_release_page_rate_limit_stops_without_retry()
    {
        var handler = new Handler(_ => new(HttpStatusCode.TooManyRequests));
        using var http = new HttpClient(handler);
        var error = await Assert.ThrowsAsync<SonoVaultLookupException>(() =>
            new SonoVaultEnrichmentProvider(http, "test-key").GetLabelReleasesAsync("8", null));
        Assert.Equal("rate_limited", error.Code);
        Assert.Equal(1, handler.Count);
    }

    [Theory]
    [InlineData(EnrichmentEntityKind.Artist, "artists")]
    [InlineData(EnrichmentEntityKind.Label, "labels")]
    public async Task Named_entity_id_takes_precedence_and_artist_metadata_has_conservative_evidence(EnrichmentEntityKind kind, string resource)
    {
        var handler = new Handler(_ => new(HttpStatusCode.OK)
        {
            Content = Json("""
                {"id":8,"name":"Act","country":"United Kingdom","formation_year":1980,"formation_date":"1980-02-03",
                 "social_links":{"instagram":"act"},"musicbrainz_id":"mbid","wikidata_id":"Q123"}
                """)
        });
        using var http = new HttpClient(handler);
        var result = await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query() with
        {
            EntityKind = kind, Name = "Act", ExternalReferences = [new("sonovault", "8"), new("musicbrainz", "other")]
        });
        var candidate = Assert.Single(result.Candidates);
        Assert.Equal($"/v1/{resource}/8", handler.Uri!.AbsolutePath);
        Assert.Equal(EnrichmentMatchBasis.ExternalReference, candidate.Match.Basis);
        Assert.All(candidate.Evidence, e => Assert.Equal("sonovault", e.Source));
        if (kind == EnrichmentEntityKind.Artist)
        {
            Assert.Equal("United Kingdom", candidate.Metadata.Country);
            Assert.Equal(1980, candidate.Metadata.FormationYear);
            Assert.Equal(new DateOnly(1980, 2, 3), candidate.Metadata.FormationDate);
            Assert.Equal("act", candidate.Metadata.SocialLinks!["instagram"]);
            Assert.Equal(3, candidate.Metadata.ExternalReferences!.Count);
            Assert.Contains(candidate.Match.Conflicts, c => c.Contains("musicbrainz"));
            Assert.Contains(candidate.Evidence, e => e.Field == EnrichmentField.SocialLinks);
        }
        else
        {
            Assert.Null(candidate.Metadata.Country);
            Assert.Null(candidate.Metadata.FormationYear);
            Assert.Null(candidate.Metadata.SocialLinks);
            Assert.Single(candidate.Metadata.ExternalReferences!);
        }
    }

    [Theory]
    [InlineData("""{"id":0,"name":"Act"}""")]
    [InlineData("""{"id":8,"name":""}""")]
    [InlineData("""{"id":8,"name":"Act","formation_date":"1980"}""")]
    [InlineData("""{"id":8,"name":"Act","formation_year":0}""")]
    [InlineData("""{"id":8,"name":"Act","social_links":{"instagram":42}}""")]
    public async Task Invalid_artist_metadata_is_an_explicit_provider_failure(string json)
    {
        var handler = new Handler(_ => new(HttpStatusCode.OK) { Content = Json(json) });
        using var http = new HttpClient(handler);
        var failure = await Assert.ThrowsAsync<SonoVaultLookupException>(() =>
            new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query() with
            { EntityKind = EnrichmentEntityKind.Artist, ExternalReferences = [new("sonovault", "8")] }).AsTask());
        Assert.Equal("invalid_response", failure.Code);
    }

    [Theory]
    [InlineData("Flat Surfaces (Kohra Remix)", "Flat Surfaces", "Kohra Remix", true)]
    [InlineData("Flat Surfaces (kohra remix)", "Flat Surfaces", "Kohra Remix", true)]
    [InlineData("Flat Surfaces (Live) (Kohra Remix)", "Flat Surfaces (Live)", "Kohra Remix", true)]
    [InlineData("Flat Surfaces (Other Remix)", "Flat Surfaces", "Kohra Remix", false)]
    [InlineData("Other Title (Kohra Remix)", "Flat Surfaces", "Kohra Remix", false)]
    [InlineData("Flat Surfaces (Live)", "Flat Surfaces (Live)", null, false)]
    [InlineData("Flat Surfaces (Kohra Remix)", "Flat Surfaces", null, false)]
    public async Task Combined_title_is_only_split_when_both_catalog_title_and_mix_match(
        string providerTitle, string catalogTitle, string? catalogMix, bool split)
    {
        var json = Track.Replace("\"Example\"", System.Text.Json.JsonSerializer.Serialize(providerTitle));
        var handler = new Handler(_ => new(HttpStatusCode.OK) { Content = Json(json) });
        using var http = new HttpClient(handler);
        var candidate = Assert.Single((await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(
            Query() with { Name = catalogTitle, MixName = catalogMix })).Candidates);
        Assert.Equal(split ? catalogTitle : providerTitle, candidate.Metadata.Name);
        if (split)
        {
            Assert.Equal(catalogMix, candidate.Metadata.MixName, ignoreCase: true);
            Assert.Empty(candidate.Match.Conflicts);
            Assert.Contains(candidate.Evidence, e => e.Field == EnrichmentField.MixName && e.Attribution!.Contains(providerTitle));
        }
        else
        {
            Assert.Null(candidate.Metadata.MixName);
            Assert.DoesNotContain(candidate.Evidence, e => e.Field == EnrichmentField.MixName);
            if (catalogMix is not null) Assert.NotEmpty(candidate.Match.Conflicts);
        }
    }

    [Theory]
    [InlineData(401, "authentication_failed")]
    [InlineData(403, "access_denied")]
    [InlineData(429, "rate_limited")]
    [InlineData(500, "upstream_failed")]
    public async Task Upstream_errors_are_explicit_safe_and_not_retried(int status, string code)
    {
        var handler = new Handler(_ => new((HttpStatusCode)status) { Content = Json("""{"detail":"sensitive upstream content"}""") });
        using var http = new HttpClient(handler);
        var error = await Assert.ThrowsAsync<SonoVaultLookupException>(() =>
            new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query()).AsTask());
        Assert.Equal(code, error.Code);
        Assert.DoesNotContain("sensitive", error.Message);
        Assert.Equal(1, handler.Count);
    }

    [Fact]
    public async Task No_match_is_distinct_from_malformed_response()
    {
        var handler = new Handler(_ => new(HttpStatusCode.NotFound));
        using var http = new HttpClient(handler);
        Assert.Empty((await new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query())).Candidates);
        handler.Respond = _ => new(HttpStatusCode.OK) { Content = Json("{}") };
        var error = await Assert.ThrowsAsync<SonoVaultLookupException>(() =>
            new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query()).AsTask());
        Assert.Equal("invalid_response", error.Code);
    }

    [Fact]
    public async Task Unconfigured_unsupported_and_cancelled_lookups_do_not_send_requests()
    {
        var handler = new Handler(_ => throw new InvalidOperationException("Must not send"));
        using var http = new HttpClient(handler);
        await Assert.ThrowsAsync<SonoVaultLookupException>(() => new SonoVaultEnrichmentProvider(http, null).FindAsync(Query()).AsTask());
        var provider = new SonoVaultEnrichmentProvider(http, "test-key");
        await Assert.ThrowsAsync<NotSupportedException>(() => provider.FindAsync(Query() with { EntityKind = (EnrichmentEntityKind)99 }).AsTask());
        using var cancelled = new CancellationTokenSource();
        cancelled.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => provider.FindAsync(Query(), cancelled.Token).AsTask());
        Assert.Equal(0, handler.Count);
    }

    private static StringContent Json(string value) => new(value, Encoding.UTF8, "application/json");

    [Fact]
    public async Task Oversized_response_is_rejected()
    {
        var handler = new Handler(_ => new(HttpStatusCode.OK) { Content = Json(new string('x', 1024 * 1024 + 1)) });
        using var http = new HttpClient(handler);
        var error = await Assert.ThrowsAsync<SonoVaultLookupException>(() =>
            new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query()).AsTask());
        Assert.Equal("invalid_response", error.Code);
    }

    [Fact]
    public async Task Network_failure_is_not_an_empty_success()
    {
        var handler = new Handler(_ => throw new HttpRequestException("Test network error"));
        using var http = new HttpClient(handler);
        var error = await Assert.ThrowsAsync<SonoVaultLookupException>(() =>
            new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(Query()).AsTask());
        Assert.Equal("unavailable", error.Code);
        Assert.Equal(1, handler.Count);
    }

    [Fact]
    public async Task Ambiguous_identity_is_rejected_before_spending_quota()
    {
        var handler = new Handler(_ => throw new InvalidOperationException("Must not send"));
        using var http = new HttpClient(handler);
        await Assert.ThrowsAsync<ArgumentException>(() => new SonoVaultEnrichmentProvider(http, "test-key").FindAsync(
            Query() with { ExternalReferences = [new("sonovault", "1"), new("sonovault", "2")] }).AsTask());
        Assert.Equal(0, handler.Count);
    }

    private sealed class Handler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        public Func<HttpRequestMessage, HttpResponseMessage> Respond { get; set; } = respond;
        public Func<HttpRequestMessage, HttpResponseMessage>? LinksRespond { get; init; }
        public List<Uri> Uris { get; } = [];
        public Uri? Uri { get; private set; }
        public string? Key { get; private set; }
        public int Count { get; private set; }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Count++;
            Uri = request.RequestUri;
            Uris.Add(Uri!);
            Key = request.Headers.GetValues("x-api-key").Single();
            if (Uri!.AbsolutePath == "/v1/tracks/links")
                return Task.FromResult(LinksRespond?.Invoke(request) ?? new(HttpStatusCode.OK) { Content = Json("""{"track_id":7,"links":[]}""") });
            return Task.FromResult(Respond(request));
        }
    }
}
