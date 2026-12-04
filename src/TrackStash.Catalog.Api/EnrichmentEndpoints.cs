using TrackStash.Catalog.Application;
using TrackStash.Catalog.Api.Middleware;
using System.Globalization;
using System.Text.Json;

namespace TrackStash.Catalog.Api;

/// <summary>Fetch and freeze a chosen candidate against the original lookup's catalog version.</summary>
public sealed record CreateEnrichmentReviewRequest(string CandidateId, string? EditionId, string CatalogVersion);
/// <summary>Explicit field selections, optional preferred classification and confirmation of a frozen review.</summary>
public sealed record ApplyEnrichmentReviewRequest(IReadOnlyList<string> Fields, string? PreferredGenre, string Reason, bool Confirmed);
/// <summary>Explicit per-Recording field intent for atomic batch apply.</summary>
public sealed record ApplyEnrichmentBatchRequest(IReadOnlyList<EnrichmentBatchSelection> Selections, string Reason, bool Confirmed);
/// <summary>Fetch a selected Release and optional SonoVault edition for track matching against the original catalog snapshot.</summary>
public sealed record CreateEnrichmentBatchRequest(string CandidateId, string CatalogVersion, string? EditionId = null);
/// <summary>Explicitly accept a SonoVault label identity after comparing candidates.</summary>
public sealed record AcceptLabelSonoVaultRequest(string CandidateId, bool Confirmed);
/// <summary>Accept an Artist or Release identity, optionally preserving server-frozen track evidence.</summary>
public sealed record AcceptNamedSonoVaultRequest(string CandidateId, bool Confirmed, string? EvidenceId = null,
    string? ReleaseId = null, string? PlacementId = null);
/// <summary>One read-only page of Releases reported for a SonoVault Label candidate.</summary>
public sealed record LabelCandidateReleasePage(string LabelId, string CatalogVersion, string CandidateId,
    IReadOnlyList<SonoVaultLabelRelease> Items, string? NextCursor, DateTimeOffset RetrievedAt);

internal static class EnrichmentEndpoints
{
    private static void MapReviews(WebApplication app)
    {
        foreach (var provider in new[] { "beatport", "sonovault" })
        app.MapPost($"/api/v1/releases/{{id}}/enrichment/{provider}/track-reviews",
            async (string id, HttpContext context, IEnrichmentApplyService service, CancellationToken ct) =>
            {
                var fields = await LabelRequests.FieldsAsync(context.Request, "application/json", ct, ["candidateId", "catalogVersion", "editionId"]);
                if (!fields.TryGetValue("candidateId", out var candidate) || candidate.ValueKind != JsonValueKind.String ||
                    !fields.TryGetValue("catalogVersion", out var version) || version.ValueKind != JsonValueKind.String)
                    throw new ApiRequestException(400, "validation_failed", "candidateId and original catalogVersion are required.");
                var edition = fields.TryGetValue("editionId", out var editionValue) ? LabelRequests.NullableString(editionValue, "editionId") : null;
                var review = await service.PrepareBatchAsync(id, candidate.GetString()!, version.GetString()!, ct, provider, edition);
                context.Response.Headers.CacheControl = "no-store";
                context.Response.Headers.ETag = LabelRequests.ETag(review.Version);
                return TypedResults.Created($"/api/v1/enrichment-track-reviews/{review.Id}", review);
            }).WithName(provider == "beatport" ? "CreateBeatportTrackReview" : "CreateSonoVaultTrackReview").WithTags("Enrichment")
            .WithSummary($"Fetch {provider} Release and track evidence and freeze conservative Recording matches")
            .WithDescription("At most 100 tracks. No canonical writes. Ambiguous/unmatched tracks are not writable. Requires original Release catalogVersion and schema 13.")
            .Accepts<CreateEnrichmentBatchRequest>("application/json").Produces<EnrichmentBatchReview>(201)
            .ProducesProblem(400).ProducesProblem(404).ProducesProblem(409).ProducesProblem(412)
            .ProducesProblem(429).ProducesProblem(502).ProducesProblem(503).ProducesProblem(504);
        app.MapGet("/api/v1/enrichment-track-reviews/{id}",
            async (string id, HttpContext context, IEnrichmentApplyService service, CancellationToken ct) =>
            {
                var review = await service.GetBatchAsync(id, ct);
                context.Response.Headers.CacheControl = "no-store";
                context.Response.Headers.ETag = LabelRequests.ETag(review.Version);
                return TypedResults.Ok(review);
            }).WithName("GetEnrichmentTrackReview").WithTags("Enrichment")
            .WithSummary("Read frozen track matches, field evidence and atomic batch outcome")
            .Produces<EnrichmentBatchReview>().ProducesProblem(400).ProducesProblem(404).ProducesProblem(409);
        app.MapPost("/api/v1/enrichment-track-reviews/{id}/apply",
            async (string id, HttpContext context, IEnrichmentApplyService service, CancellationToken ct) =>
            {
                var version = LabelRequests.ExpectedVersion(context.Request);
                var fields = await LabelRequests.FieldsAsync(context.Request, "application/json", ct, ["selections", "reason", "confirmed"]);
                if (!fields.TryGetValue("selections", out var selections) || selections.ValueKind != JsonValueKind.Array ||
                    selections.GetArrayLength() is 0 or > 100 || !fields.TryGetValue("reason", out var reason) || reason.ValueKind != JsonValueKind.String ||
                    !fields.TryGetValue("confirmed", out var confirmed) || confirmed.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                    throw new ApiRequestException(400, "validation_failed", "Bounded selections, reason and boolean confirmation are required.");
                var intent = new List<EnrichmentBatchSelection>();
                foreach (var selection in selections.EnumerateArray())
                {
                    if (selection.ValueKind != JsonValueKind.Object ||
                        selection.EnumerateObject().Any(p => p.Name is not ("reviewId" or "fields" or "preferredGenre")) ||
                        selection.EnumerateObject().GroupBy(p => p.Name).Any(g => g.Count() > 1) ||
                        !selection.TryGetProperty("reviewId", out var reviewId) || reviewId.ValueKind != JsonValueKind.String ||
                        !selection.TryGetProperty("fields", out var chosen) || chosen.ValueKind != JsonValueKind.Array ||
                        chosen.GetArrayLength() is 0 or > 20 || chosen.EnumerateArray().Any(f => f.ValueKind != JsonValueKind.String))
                        throw new ApiRequestException(400, "validation_failed", "Each selection requires a reviewId and bounded field names only.");
                    var preferred = selection.TryGetProperty("preferredGenre", out var genre) ? LabelRequests.NullableString(genre, "preferredGenre") : null;
                    intent.Add(new(reviewId.GetString()!, chosen.EnumerateArray().Select(f => f.GetString()!).ToArray(), preferred));
                }
                var result = await service.ApplyBatchAsync(id, version, intent, reason.GetString()!, confirmed.GetBoolean(), ct);
                context.Response.Headers.CacheControl = "no-store";
                return TypedResults.Ok(result);
            }).WithName("ApplyEnrichmentTrackReview").WithTags("Enrichment")
            .WithSummary("Apply selected matched Recordings atomically using frozen evidence and original If-Match")
            .WithDescription("No provider calls. All selected Recording changes and audits succeed together or roll back. Release context and selected Recording snapshots are rechecked; identical retries return the saved outcome.")
            .Accepts<ApplyEnrichmentBatchRequest>("application/json").Produces<EnrichmentBatchOutcome>()
            .ProducesProblem(400).ProducesProblem(404).ProducesProblem(409).ProducesProblem(410).ProducesProblem(412).ProducesProblem(428);
        foreach (var (resource, kind) in new[] { ("recordings", EnrichmentEntityKind.Recording), ("releases", EnrichmentEntityKind.Release) })
        foreach (var provider in new[] { "sonovault", "beatport" })
        {
            app.MapPost($"/api/v1/{resource}/{{id}}/enrichment/{provider}/reviews",
                async (string id, HttpContext context, IEnrichmentApplyService service, CancellationToken ct) =>
                {
                    var fields = await LabelRequests.FieldsAsync(context.Request, "application/json", ct, ["candidateId", "editionId", "catalogVersion"]);
                    string Required(string field) => fields.TryGetValue(field, out var value) &&
                        value.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(value.GetString())
                        ? value.GetString()! : throw new ApiRequestException(400, "validation_failed", $"{field} is required.");
                    var editionId = fields.TryGetValue("editionId", out var edition) ? LabelRequests.NullableString(edition, "editionId") : null;
                    var review = await service.PrepareAsync(kind, id, Required("candidateId"), editionId, Required("catalogVersion"), ct, provider);
                    context.Response.Headers.CacheControl = "no-store";
                    context.Response.Headers.ETag = LabelRequests.ETag(review.Version);
                    return TypedResults.Created($"/api/v1/enrichment-reviews/{review.Id}", review);
                })
                .WithName(provider == "sonovault" ? $"Create{kind}EnrichmentReview" : $"Create{kind}BeatportEnrichmentReview").WithTags("Enrichment")
                .WithSummary($"Fetch and freeze the chosen {provider} candidate for selective reviewed apply")
                .WithDescription("SonoVault uses one provider request; Beatport uses one broker call for Recordings or two for Releases. Requires schema 13. Stores a draft review only; no client-supplied proposal values are accepted.")
                .Accepts<CreateEnrichmentReviewRequest>("application/json").Produces<EnrichmentReview>(201)
                .ProducesProblem(400).ProducesProblem(404).ProducesProblem(409).ProducesProblem(412)
                .ProducesProblem(429).ProducesProblem(502).ProducesProblem(503).ProducesProblem(504);
        }
        app.MapGet("/api/v1/enrichment-reviews/{id}",
            async (string id, HttpContext context, IEnrichmentApplyService service, CancellationToken ct) =>
            {
                var review = await service.GetAsync(id, ct);
                context.Response.Headers.CacheControl = "no-store";
                context.Response.Headers.ETag = LabelRequests.ETag(review.Version);
                return TypedResults.Ok(review);
            }).WithName("GetEnrichmentReview").WithTags("Enrichment")
            .WithSummary("Read the frozen enrichment review and saved outcome")
            .Produces<EnrichmentReview>().ProducesProblem(404).ProducesProblem(409);
        app.MapPost("/api/v1/enrichment-reviews/{id}/apply",
            async (string id, HttpContext context, IEnrichmentApplyService service, CancellationToken ct) =>
            {
                var version = LabelRequests.ExpectedVersion(context.Request);
                var fields = await LabelRequests.FieldsAsync(context.Request, "application/json", ct, ["fields", "preferredGenre", "reason", "confirmed"]);
                if (!fields.TryGetValue("fields", out var selection) || selection.ValueKind != JsonValueKind.Array ||
                    selection.GetArrayLength() > 20 || selection.EnumerateArray().Any(v => v.ValueKind != JsonValueKind.String) ||
                    !fields.TryGetValue("reason", out var reason) || reason.ValueKind != JsonValueKind.String ||
                    !fields.TryGetValue("confirmed", out var confirmed) || confirmed.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                    throw new ApiRequestException(400, "validation_failed", "fields, reason and boolean confirmed are required.");
                var preferred = fields.TryGetValue("preferredGenre", out var genre) ? LabelRequests.NullableString(genre, "preferredGenre") : null;
                var result = await service.ApplyAsync(id, version, selection.EnumerateArray().Select(v => v.GetString()!).ToArray(),
                    preferred, reason.GetString()!, confirmed.GetBoolean(), ct);
                context.Response.Headers.CacheControl = "no-store";
                return TypedResults.Ok(result);
            }).WithName("ApplyEnrichmentReview").WithTags("Enrichment")
            .WithSummary("Atomically apply explicitly selected fields with original If-Match and immutable audit")
            .WithDescription("Requires confirmation and reason. Rechecks complete catalog state, identity ownership and classification choices. Identical retries return the saved outcome; changed intent conflicts.")
            .Accepts<ApplyEnrichmentReviewRequest>("application/json").Produces<EnrichmentApplyOutcome>()
            .ProducesProblem(400).ProducesProblem(404).ProducesProblem(409).ProducesProblem(410).ProducesProblem(412).ProducesProblem(428);
    }
    public static void MapEnrichment(this WebApplication app)
    {
        MapReviews(app);
        app.MapPost("/api/v1/enrichment/sonovault/tracks/beatport/{beatportTrackId}",
            async (string beatportTrackId, HttpContext context, ISonoVaultTrackIdentityLookup provider,
                SonoVaultTrackEvidenceStore evidenceStore, CancellationToken ct) =>
            {
                if (!long.TryParse(beatportTrackId, NumberStyles.None, CultureInfo.InvariantCulture, out var number) ||
                    number <= 0 || beatportTrackId != number.ToString(CultureInfo.InvariantCulture))
                    throw new ApiRequestException(400, "validation_failed", "The Beatport Track ID must be a positive integer.");
                context.Response.Headers.CacheControl = "no-store";
                var evidence = await provider.FindByBeatportAsync(beatportTrackId, ct);
                return TypedResults.Ok(evidence.BeatportIdConfirmed ? evidence with { EvidenceId = evidenceStore.Add(evidence) } : evidence);
            }).WithName("LookupSonoVaultTrackIdentityEvidence").WithTags("Enrichment")
            .WithSummary("Inspect SonoVault Artist and Release evidence for a Beatport Track")
            .WithDescription("At most two provider requests. The returned Release is representative, not proof of a catalog edition. No identities or metadata are saved.")
            .Produces<SonoVaultTrackIdentityEvidence>().ProducesProblem(400).ProducesProblem(404)
            .ProducesProblem(429).ProducesProblem(502).ProducesProblem(503).ProducesProblem(504);
        foreach (var (resource, kind) in new[] { ("artists", EnrichmentEntityKind.Artist), ("releases", EnrichmentEntityKind.Release) })
        {
            app.MapPost($"/api/v1/{resource}/{{id}}/enrichment/sonovault/accept",
                async (string id, HttpContext context, INamedSonoVaultIdentityService service, CancellationToken ct) =>
                {
                    var version = LabelRequests.ExpectedVersion(context.Request);
                    var fields = await LabelRequests.FieldsAsync(context.Request, "application/json", ct,
                        ["candidateId", "confirmed", "evidenceId", "releaseId", "placementId"]);
                    if (!fields.TryGetValue("candidateId", out var candidate) || candidate.ValueKind != JsonValueKind.String ||
                        !fields.TryGetValue("confirmed", out var confirmed) || confirmed.ValueKind != JsonValueKind.True)
                        throw new ApiRequestException(400, "validation_failed", "A candidateId and explicit confirmation are required.");
                    var selectionFields = new[] { "evidenceId", "releaseId", "placementId" };
                    var supplied = selectionFields.Count(fields.ContainsKey);
                    if (supplied is not (0 or 3) || supplied == 3 && selectionFields.Any(key =>
                            fields[key].ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(fields[key].GetString())))
                        throw new ApiRequestException(400, "validation_failed", "Supply all three track evidence fields or none.");
                    var selection = supplied == 0 ? null : new IdentityTrackEvidenceSelection(
                        fields["evidenceId"].GetString()!, fields["releaseId"].GetString()!, fields["placementId"].GetString()!);
                    var result = await service.ChangeAsync(kind, id, version, candidate.GetString()!, true, selection, ct);
                    context.Response.Headers.CacheControl = "no-store";
                    context.Response.Headers.ETag = LabelRequests.ETag(result.Version);
                    return TypedResults.Ok(result);
                }).WithName($"Accept{kind}SonoVaultIdentity").WithTags("Enrichment")
                .WithSummary($"Accept a SonoVault {kind} identity")
                .WithDescription("Requires If-Match and confirmation. Fetches the candidate once, checks identity ownership and preserves other fields.")
                .Accepts<AcceptNamedSonoVaultRequest>("application/json").Produces<NamedSonoVaultIdentityOutcome>()
                .ProducesProblem(400).ProducesProblem(404).ProducesProblem(409).ProducesProblem(412).ProducesProblem(428)
                .ProducesProblem(429).ProducesProblem(502).ProducesProblem(503).ProducesProblem(504);
            app.MapDelete($"/api/v1/{resource}/{{id}}/enrichment/sonovault/identities/{{candidateId}}",
                async (string id, string candidateId, HttpContext context, INamedSonoVaultIdentityService service, CancellationToken ct) =>
                {
                    var result = await service.ChangeAsync(kind, id, LabelRequests.ExpectedVersion(context.Request), candidateId, false, ct: ct);
                    context.Response.Headers.CacheControl = "no-store";
                    context.Response.Headers.ETag = LabelRequests.ETag(result.Version);
                    return TypedResults.Ok(result);
                }).WithName($"Remove{kind}SonoVaultIdentity").WithTags("Enrichment")
                .WithSummary($"Remove a SonoVault {kind} identity")
                .WithDescription("Requires If-Match. Removes one identity without a provider request or changes to metadata.")
                .Produces<NamedSonoVaultIdentityOutcome>().ProducesProblem(400).ProducesProblem(404)
                .ProducesProblem(409).ProducesProblem(412).ProducesProblem(428);
        }
        app.MapDelete("/api/v1/labels/{id}/enrichment/sonovault/identities/{candidateId}",
            async (string id, string candidateId, HttpContext context, ILabelSonoVaultService service, CancellationToken ct) =>
            {
                var result = await service.RemoveAsync(id, LabelRequests.ExpectedVersion(context.Request), candidateId, ct);
                context.Response.Headers.CacheControl = "no-store";
                context.Response.Headers.ETag = LabelRequests.ETag(result.Version);
                return TypedResults.Ok(result);
            }).WithName("RemoveLabelSonoVaultIdentity").WithTags("Enrichment")
            .WithSummary("Remove a SonoVault label identity")
            .WithDescription("Requires the label's current If-Match. Removes only the selected identity, records the removal, and preserves label details. No provider request.")
            .Produces<LabelSonoVaultRemovalOutcome>().ProducesProblem(400).ProducesProblem(404)
            .ProducesProblem(409).ProducesProblem(412).ProducesProblem(428);
        app.MapPost("/api/v1/labels/{id}/enrichment/sonovault/accept",
            async (string id, HttpContext context, ILabelSonoVaultService service, CancellationToken ct) =>
            {
                var version = LabelRequests.ExpectedVersion(context.Request);
                var fields = await LabelRequests.FieldsAsync(context.Request, "application/json", ct, ["candidateId", "confirmed"]);
                if (!fields.TryGetValue("candidateId", out var candidate) || candidate.ValueKind != JsonValueKind.String ||
                    !fields.TryGetValue("confirmed", out var confirmed) || confirmed.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                    throw new ApiRequestException(400, "validation_failed", "candidateId and boolean confirmation are required.");
                var result = await service.AcceptAsync(id, version, candidate.GetString()!, confirmed.GetBoolean(), ct);
                context.Response.Headers.CacheControl = "no-store";
                context.Response.Headers.ETag = LabelRequests.ETag(result.Version);
                return TypedResults.Ok(result);
            }).WithName("AcceptLabelSonoVaultIdentity").WithTags("Enrichment")
            .WithSummary("Accept a selected SonoVault label identity")
            .WithDescription("Fetches the selected candidate, verifies the original label ETag and identity ownership, and saves an accepted observation. Existing label fields are preserved.")
            .Accepts<AcceptLabelSonoVaultRequest>("application/json").Produces<LabelSonoVaultOutcome>()
            .ProducesProblem(400).ProducesProblem(404).ProducesProblem(409).ProducesProblem(412).ProducesProblem(428)
            .ProducesProblem(429).ProducesProblem(502).ProducesProblem(503).ProducesProblem(504);
        app.MapPost("/api/v1/labels/{id}/enrichment/sonovault/candidates/{candidateId}/releases",
            async (string id, string candidateId, HttpContext context, ILabelService labels,
                ISonoVaultLabelReleaseLookup provider, CancellationToken ct) =>
            {
                if (!long.TryParse(candidateId, NumberStyles.None, CultureInfo.InvariantCulture, out var number) ||
                    number <= 0 || candidateId != number.ToString(CultureInfo.InvariantCulture))
                    throw new ApiRequestException(400, "validation_failed", "The SonoVault Label ID must be a positive integer.");
                if (context.Request.Query.Keys.Any(key => key != "cursor") ||
                    context.Request.Query.TryGetValue("cursor", out var cursors) && cursors.Count != 1)
                    throw new ApiRequestException(400, "validation_failed", "Supply at most one cursor.");
                var cursor = context.Request.Query.TryGetValue("cursor", out var value) ? value[0] : null;
                if (cursor is not null && (string.IsNullOrWhiteSpace(cursor) || cursor.Length > 2048))
                    throw new ApiRequestException(400, "validation_failed", "The SonoVault cursor is invalid.");
                var label = await labels.GetAsync(id, ct)
                    ?? throw new EnrichmentRequestException("label_not_found", "Catalog Label was not found.");
                var page = await provider.GetLabelReleasesAsync(candidateId, cursor, ct);
                context.Response.Headers.CacheControl = "no-store";
                return TypedResults.Ok(new LabelCandidateReleasePage(id, label.Version, candidateId, page.Items, page.NextCursor, page.RetrievedAt));
            }).WithName("ListSonoVaultLabelCandidateReleases").WithTags("Enrichment")
            .WithSummary("Inspect Releases reported for a SonoVault Label candidate")
            .WithDescription("One provider request per page. Reported Releases and Label IDs are evidence only; no identity or metadata is saved.")
            .Produces<LabelCandidateReleasePage>().ProducesProblem(400).ProducesProblem(404)
            .ProducesProblem(429).ProducesProblem(502).ProducesProblem(503).ProducesProblem(504);
        app.MapPost("/api/v1/recordings/{id}/enrichment/beatport",
            async (string id, HttpContext context, IRecordingEnrichmentService service, CancellationToken ct) =>
            {
                context.Response.Headers.CacheControl = "no-store";
                return TypedResults.Ok(await service.FindAsync(id, "beatport", ct));
            }).WithName("LookupRecordingBeatportEnrichment").WithTags("Enrichment")
            .WithSummary("Compare Beatport track metadata with a canonical Recording without applying it")
            .WithDescription("One bounded broker call. Existing Beatport identity first, then ISRC, then title/mix search with known primary Artists. No pagination, identity acceptance or media writes.")
            .Produces<EnrichmentLookup>().ProducesProblem(400).ProducesProblem(404).ProducesProblem(409)
            .ProducesProblem(429).ProducesProblem(502).ProducesProblem(503).ProducesProblem(504);
        app.MapPost("/api/v1/releases/{id}/enrichment/beatport",
            async (string id, HttpContext context, INamedEntityEnrichmentService service, CancellationToken ct) =>
            {
                context.Response.Headers.CacheControl = "no-store";
                return TypedResults.Ok(await service.FindAsync(EnrichmentEntityKind.Release, id, "beatport", ct));
            })
            .WithName("LookupReleaseBeatportEnrichment").WithTags("Enrichment")
            .WithSummary("Compare Beatport Release metadata without applying it")
            .Produces<EnrichmentLookup>().ProducesProblem(400).ProducesProblem(404).ProducesProblem(409)
            .ProducesProblem(429).ProducesProblem(502).ProducesProblem(503).ProducesProblem(504);
        app.MapPost("/api/v1/releases/{id}/enrichment/beatport/candidates/{candidateId}",
            async (string id, string candidateId, HttpContext context, INamedEntityEnrichmentService service, CancellationToken ct) =>
            {
                context.Response.Headers.CacheControl = "no-store";
                return TypedResults.Ok(await service.FindAsync(EnrichmentEntityKind.Release, id, "beatport", ct, candidateId));
            })
            .WithName("LookupReleaseBeatportCandidate").WithTags("Enrichment")
            .WithSummary("Explicitly fetch Beatport Release and track details for comparison")
            .Produces<EnrichmentLookup>().ProducesProblem(400).ProducesProblem(404).ProducesProblem(409)
            .ProducesProblem(429).ProducesProblem(502).ProducesProblem(503).ProducesProblem(504);
        foreach (var (resource, kind) in new[] { ("artists", EnrichmentEntityKind.Artist), ("labels", EnrichmentEntityKind.Label), ("releases", EnrichmentEntityKind.Release) })
        {
            app.MapPost($"/api/v1/{resource}/{{id}}/enrichment/sonovault",
                async (string id, HttpContext context, INamedEntityEnrichmentService service, CancellationToken ct) =>
                {
                    if (context.Request.Query.TryGetValue("cursor", out var cursors) && cursors.Count != 1)
                        throw new ApiRequestException(400, "validation_failed", "Supply at most one cursor.");
                    if (context.Request.Query.TryGetValue("byName", out var byNameValues) &&
                        (byNameValues.Count != 1 ||
                         !bool.TryParse(byNameValues[0], out _)))
                        throw new ApiRequestException(400, "validation_failed", "byName must be a single boolean.");
                    var byName = context.Request.Query.TryGetValue("byName", out var byNameQuery) &&
                        bool.Parse(byNameQuery[0]!);
                    context.Response.Headers.CacheControl = "no-store";
                    return TypedResults.Ok(await service.FindAsync(kind, id, "sonovault", ct,
                        cursor: context.Request.Query.TryGetValue("cursor", out var cursor) ? cursor[0] : null, lookupByName: byName));
                })
                .WithName($"Lookup{kind}SonoVaultEnrichment").WithTags("Enrichment")
                .WithSummary($"Explicitly look up SonoVault metadata for a canonical {kind} without modifying it")
                .WithDescription("Uses the catalog name and provider identities, never private profile notes. At most one provider request; byName=true searches instead of following a stored ID. Label searches may use the previous nextCursor as cursor. No accepted links or saved metadata.")
                .Produces<EnrichmentLookup>().ProducesProblem(400).ProducesProblem(404)
                .ProducesProblem(429).ProducesProblem(502).ProducesProblem(503).ProducesProblem(504);
        }
        app.MapPost("/api/v1/releases/{id}/enrichment/sonovault/candidates/{candidateId}",
            async (string id, string candidateId, string? editionId, HttpContext context,
                INamedEntityEnrichmentService service, CancellationToken ct) =>
            {
                context.Response.Headers.CacheControl = "no-store";
                return TypedResults.Ok(await service.FindAsync(EnrichmentEntityKind.Release, id, "sonovault", ct, candidateId, editionId));
            })
            .WithName("LookupReleaseSonoVaultCandidate").WithTags("Enrichment")
            .WithSummary("Explicitly fetch a SonoVault Release candidate or selected edition for comparison")
            .WithDescription("One bounded provider request; candidate and edition IDs are numeric provider identities, never accepted canonical links. Optional editionId selects track numbering.")
            .Produces<EnrichmentLookup>().ProducesProblem(400).ProducesProblem(404)
            .ProducesProblem(429).ProducesProblem(502).ProducesProblem(503).ProducesProblem(504);
        app.MapPost("/api/v1/recordings/{id}/enrichment/sonovault",
            async (string id, HttpContext context, IRecordingEnrichmentService service, CancellationToken ct) =>
            {
                context.Response.Headers.CacheControl = "no-store";
                return TypedResults.Ok(await service.FindAsync(id, "sonovault", ct));
            })
            .WithName("LookupRecordingSonoVaultEnrichment").WithTags("Enrichment")
            .WithSummary("Explicitly look up SonoVault metadata for a canonical Recording without modifying it")
            .WithDescription("Consumes at most one provider request. Returns candidates for comparison, not a saved import or accepted metadata.")
            .Produces<EnrichmentLookup>().ProducesProblem(400).ProducesProblem(404)
            .ProducesProblem(409).ProducesProblem(429).ProducesProblem(502).ProducesProblem(503).ProducesProblem(504);
    }
}
