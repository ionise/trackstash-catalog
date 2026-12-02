using System.Globalization;
using TrackStash.Core.Normalization;
using TrackStash.Core.Storage;

namespace TrackStash.Catalog.Application;

public sealed record LabelSonoVaultOutcome(string LabelId, string CandidateId, string Version, bool AlreadyAccepted);
/// <summary>Confirms a removed label identity and the resulting catalog version.</summary>
public sealed record LabelSonoVaultRemovalOutcome(string LabelId, string CandidateId, string Version);

public interface ILabelSonoVaultService
{
    ValueTask<LabelSonoVaultOutcome> AcceptAsync(string labelId, string version, string candidateId, bool confirmed, CancellationToken ct = default);
    ValueTask<LabelSonoVaultRemovalOutcome> RemoveAsync(string labelId, string version, string candidateId, CancellationToken ct = default);
}

public sealed class LabelSonoVaultService(IStorageProvider storage, ILabelService labels, INamedEntityEnrichmentService enrichment)
    : ILabelSonoVaultService
{
    public async ValueTask<LabelSonoVaultRemovalOutcome> RemoveAsync(string labelId, string version, string candidateId,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(candidateId) || candidateId.Length > 256)
            throw new EnrichmentApplyException(400, "enrichment_invalid_apply", "A SonoVault identity is required.");
        if (await storage.Migrations.GetCurrentVersionAsync(ct).ConfigureAwait(false) < 5)
            throw new EnrichmentApplyException(409, "enrichment_schema_required", "Label identity removal requires schema 5 or later.");
        await using var unit = await storage.BeginUnitOfWorkAsync(ct).ConfigureAwait(false);
        var result = await unit.Labels.RemoveSonoVaultAsync(labelId, version, candidateId, ct).ConfigureAwait(false);
        if (result.Status == LabelReferenceAcceptanceStatus.Accepted)
        {
            await unit.CommitAsync(ct).ConfigureAwait(false);
            return new(labelId, candidateId, result.Label!.Version);
        }
        throw result.Status switch
        {
            LabelReferenceAcceptanceStatus.Stale => new EnrichmentApplyException(412, "enrichment_state_changed", "The label changed. Reload before removing its identity."),
            LabelReferenceAcceptanceStatus.ReferenceNotFound => new EnrichmentApplyException(404, "enrichment_identity_not_found", "This SonoVault identity is not linked to the label."),
            _ => new EnrichmentApplyException(404, "enrichment_entity_not_found", "Catalog label was not found."),
        };
    }

    public async ValueTask<LabelSonoVaultOutcome> AcceptAsync(string labelId, string version, string candidateId, bool confirmed,
        CancellationToken ct = default)
    {
        if (!confirmed || !long.TryParse(candidateId, NumberStyles.None, CultureInfo.InvariantCulture, out var number) || number <= 0 ||
            candidateId != number.ToString(CultureInfo.InvariantCulture))
            throw new EnrichmentApplyException(400, "enrichment_invalid_apply", "Confirm a valid SonoVault label identity.");
        if (await storage.Migrations.GetCurrentVersionAsync(ct).ConfigureAwait(false) < 5)
            throw new EnrichmentApplyException(409, "enrichment_schema_required", "Label identity acceptance requires schema 5 or later.");
        var label = await labels.GetAsync(labelId, ct).ConfigureAwait(false)
            ?? throw new EnrichmentApplyException(404, "enrichment_entity_not_found", "Catalog label was not found.");
        if (label.Version != version)
            throw new EnrichmentApplyException(412, "enrichment_state_changed", "The label changed since lookup. Look up again.");
        if (EntityNameNormalizer.NormalizeStrict(label.Name) == EntityNameNormalizer.NormalizeStrict("Not on Label"))
            throw new EnrichmentApplyException(409, "enrichment_placeholder", "Not on Label is a placeholder, not a provider label.");
        var lookup = await enrichment.FindAsync(EnrichmentEntityKind.Label, labelId, "sonovault", ct, candidateId).ConfigureAwait(false);
        if (lookup.Query.CatalogVersion != version)
            throw new EnrichmentApplyException(412, "enrichment_state_changed", "The label changed since lookup. Look up again.");
        var candidate = lookup.Candidates.SingleOrDefault(c => c.EntityKind == EnrichmentEntityKind.Label &&
            c.ProviderId == "sonovault" && c.CandidateId == candidateId);
        if (candidate?.Metadata.Name is not { Length: > 0 } name)
            throw new EnrichmentApplyException(409, "enrichment_candidate_unavailable", "The selected SonoVault label is unavailable.");
        await using var unit = await storage.BeginUnitOfWorkAsync(ct).ConfigureAwait(false);
        var result = await unit.Labels.AcceptSonoVaultAsync(labelId, version, candidateId, name, lookup.RetrievedAt, ct).ConfigureAwait(false);
        if (result.Status is LabelReferenceAcceptanceStatus.Accepted or LabelReferenceAcceptanceStatus.AlreadyAccepted)
        {
            await unit.CommitAsync(ct).ConfigureAwait(false);
            return new(labelId, candidateId, result.Label!.Version, result.Status == LabelReferenceAcceptanceStatus.AlreadyAccepted);
        }
        throw result.Status switch
        {
            LabelReferenceAcceptanceStatus.NotFound => new EnrichmentApplyException(404, "enrichment_entity_not_found", "Catalog label was not found."),
            LabelReferenceAcceptanceStatus.Stale => new EnrichmentApplyException(412, "enrichment_state_changed", "The label changed since lookup. Look up again."),
            LabelReferenceAcceptanceStatus.Placeholder => new EnrichmentApplyException(409, "enrichment_placeholder", "Not on Label is a placeholder, not a provider label."),
            _ => new EnrichmentApplyException(409, "enrichment_identity_conflict", "This SonoVault identity conflicts with an existing label identity."),
        };
    }
}
