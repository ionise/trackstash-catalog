using System.Globalization;
using System.Text.Json;
using TrackStash.Core.Storage;

namespace TrackStash.Catalog.Application;

/// <summary>Confirms a SonoVault identity change and the resulting catalog version.</summary>
public sealed record NamedSonoVaultIdentityOutcome(string EntityId, string CandidateId, string Version, bool Changed);
/// <summary>Identifies server-frozen track evidence and the catalog placement used to review it.</summary>
public sealed record IdentityTrackEvidenceSelection(string EvidenceId, string ReleaseId, string PlacementId);

public interface INamedSonoVaultIdentityService
{
    ValueTask<NamedSonoVaultIdentityOutcome> ChangeAsync(EnrichmentEntityKind kind, string id, string version,
        string candidateId, bool accept, IdentityTrackEvidenceSelection? trackEvidence = null, CancellationToken ct = default);
}

public sealed class NamedSonoVaultIdentityService(IStorageProvider storage, INamedEntityEnrichmentService enrichment,
    SonoVaultTrackEvidenceStore evidenceStore)
    : INamedSonoVaultIdentityService
{
    public async ValueTask<NamedSonoVaultIdentityOutcome> ChangeAsync(EnrichmentEntityKind kind, string id, string version,
        string candidateId, bool accept, IdentityTrackEvidenceSelection? trackEvidence = null, CancellationToken ct = default)
    {
        var storageKind = kind switch
        {
            EnrichmentEntityKind.Artist => CatalogEntityKind.Artist,
            EnrichmentEntityKind.Release => CatalogEntityKind.Release,
            _ => throw new EnrichmentApplyException(400, "enrichment_invalid_apply", "Only Artist and Release identities are supported."),
        };
        if (!long.TryParse(candidateId, NumberStyles.None, CultureInfo.InvariantCulture, out var number) ||
            number <= 0 || candidateId != number.ToString(CultureInfo.InvariantCulture))
            throw new EnrichmentApplyException(400, "enrichment_invalid_apply", "A valid SonoVault identity is required.");
        if (await storage.Migrations.GetCurrentVersionAsync(ct).ConfigureAwait(false) < 9)
            throw new EnrichmentApplyException(409, "enrichment_schema_required", "Identity changes require schema 9 or later.");
        SonoVaultTrackIdentityEvidence? track = null;
        if (accept && trackEvidence is not null)
        {
            track = evidenceStore.Get(trackEvidence.EvidenceId);
            var reported = kind == EnrichmentEntityKind.Artist
                ? track.Artists.Any(a => a.Reference?.Source == "sonovault" && a.Reference.ExternalId == candidateId)
                : track.Releases.Any(r => r.Id == candidateId);
            if (!track.BeatportIdConfirmed || !reported)
                throw new EnrichmentApplyException(409, "enrichment_evidence_conflict", "The track evidence does not report this identity.");
        }
        await using (var read = await storage.BeginUnitOfWorkAsync(ct).ConfigureAwait(false))
        {
            var metadata = await read.CatalogFoundations!.GetMetadataAsync(storageKind, id, ct).ConfigureAwait(false)
                ?? throw new EnrichmentApplyException(404, "enrichment_entity_not_found", "Catalog entity was not found.");
            if (metadata.Version != version)
                throw new EnrichmentApplyException(412, "enrichment_state_changed", "The entity changed. Look up again.");
            if (accept)
            {
                var owners = await read.CatalogFoundations.ListReferenceOwnersAsync(storageKind, "sonovault", ct).ConfigureAwait(false);
                var matching = owners.Where(r => long.TryParse(r.ExternalId, NumberStyles.None, CultureInfo.InvariantCulture, out var existing)
                    && existing == number).ToArray();
                if (matching.Any(r => r.OwnerId != id))
                    throw new EnrichmentApplyException(409, "enrichment_identity_conflict", "This SonoVault identity belongs to another entity.");
                if (matching.Any(r => r.OwnerId == id))
                    return new(id, candidateId, version, false);
                if (trackEvidence is not null && track is not null)
                    await ValidateTrackAsync(read, kind, id, trackEvidence, track, ct).ConfigureAwait(false);
            }
        }
        string? evidence = null;
        var retrieved = DateTimeOffset.UtcNow;
        if (accept)
        {
            var lookup = await enrichment.FindAsync(kind, id, "sonovault", ct, candidateId).ConfigureAwait(false);
            if (lookup.Query.CatalogVersion != version)
                throw new EnrichmentApplyException(412, "enrichment_state_changed", "The entity changed since lookup. Look up again.");
            var candidate = lookup.Candidates.SingleOrDefault(c => c.EntityKind == kind &&
                c.ProviderId == "sonovault" && c.CandidateId == candidateId);
            if (candidate?.Metadata.Name is not { Length: > 0 })
                throw new EnrichmentApplyException(409, "enrichment_candidate_unavailable", "The selected SonoVault identity is unavailable.");
            retrieved = lookup.RetrievedAt;
            evidence = JsonSerializer.Serialize(new { candidate.CandidateId, candidate.Metadata.Name, RetrievedAt = retrieved });
        }
        await using var unit = await storage.BeginUnitOfWorkAsync(ct).ConfigureAwait(false);
        var foundation = unit.CatalogFoundations
            ?? throw new EnrichmentApplyException(503, "enrichment_storage_unavailable", "Identity storage is unavailable.");
        var entity = kind == EnrichmentEntityKind.Artist
            ? (CanonicalEntity?)await unit.Artists.GetByIdAsync(id, ct).ConfigureAwait(false)
            : await unit.Releases.GetByIdAsync(id, ct).ConfigureAwait(false);
        if (entity is null)
            throw new EnrichmentApplyException(404, "enrichment_entity_not_found", "Catalog entity was not found.");
        if (trackEvidence is not null && track is not null)
        {
            var (placement, recording) = await ValidateTrackAsync(unit, kind, id, trackEvidence, track, ct).ConfigureAwait(false);
            evidence = JsonSerializer.Serialize(new { TrackIdentityEvidence = new {
                CandidateId = candidateId, RetrievedAt = retrieved, Track = track,
                CatalogReleaseId = trackEvidence.ReleaseId, PlacementId = placement.Id,
                PlacementVersion = placement.Version, RecordingId = recording.Id, RecordingVersion = recording.Version,
                CatalogTitle = recording.Title ?? recording.Name, CatalogIsrc = recording.Isrc } });
        }
        var result = await foundation.ChangeSonoVaultIdentityAsync(storageKind, id, version, candidateId, accept, evidence, retrieved, ct).ConfigureAwait(false);
        await unit.CommitAsync(ct).ConfigureAwait(false);
        return new(id, candidateId, result.Version, result.Changed);
    }

    private static async ValueTask<(ReleasePlacement Placement, Recording Recording)> ValidateTrackAsync(
        IUnitOfWork unit, EnrichmentEntityKind kind, string id, IdentityTrackEvidenceSelection selection,
        SonoVaultTrackIdentityEvidence track, CancellationToken ct)
    {
        var foundation = unit.CatalogFoundations!;
        var placement = (await foundation.GetPlacementsAsync(selection.ReleaseId, ct).ConfigureAwait(false))
            .SingleOrDefault(p => p.Id == selection.PlacementId)
            ?? throw new EnrichmentApplyException(412, "enrichment_state_changed", "The catalog track placement changed. Look up again.");
        var recording = await unit.Recordings.GetByIdAsync(placement.RecordingId, ct).ConfigureAwait(false)
            ?? throw new EnrichmentApplyException(412, "enrichment_state_changed", "The catalog Recording changed. Look up again.");
        if (!placement.ExternalReferences.Concat(recording.ExternalReferences)
            .Any(r => r.Source == "beatport" && r.ExternalId == track.BeatportTrackId))
            throw new EnrichmentApplyException(412, "enrichment_state_changed", "The Beatport track identity changed. Look up again.");
        if (kind == EnrichmentEntityKind.Release && selection.ReleaseId != id ||
            kind == EnrichmentEntityKind.Artist && !placement.Credits.Concat(
                await foundation.GetCreditsAsync(CatalogEntityKind.Recording, recording.Id, ct).ConfigureAwait(false))
                .Any(c => c.ArtistId == id))
            throw new EnrichmentApplyException(409, "enrichment_evidence_conflict", "The track is not associated with this catalog entity.");
        return (placement, recording);
    }
}
