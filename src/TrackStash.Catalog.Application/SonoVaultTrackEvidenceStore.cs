namespace TrackStash.Catalog.Application;

/// <summary>Short-lived server-owned track evidence, reusable for multiple explicit identity decisions.</summary>
public sealed class SonoVaultTrackEvidenceStore(TimeProvider clock)
{
    private readonly Dictionary<string, (SonoVaultTrackIdentityEvidence Evidence, DateTimeOffset Expires)> entries = [];
    private readonly object sync = new();

    public string Add(SonoVaultTrackIdentityEvidence evidence)
    {
        lock (sync)
        {
            var now = clock.GetUtcNow();
            foreach (var key in entries.Where(e => e.Value.Expires <= now).Select(e => e.Key).ToArray())
                entries.Remove(key);
            if (entries.Count >= 1000)
                throw new EnrichmentApplyException(503, "enrichment_evidence_capacity", "Track evidence capacity is full. Try again after existing evidence expires.");
            var id = Guid.NewGuid().ToString("N");
            entries.Add(id, (evidence, now.AddMinutes(30)));
            return id;
        }
    }

    public SonoVaultTrackIdentityEvidence Get(string id)
    {
        lock (sync)
        {
            if (!entries.TryGetValue(id, out var item) || item.Expires <= clock.GetUtcNow())
                throw new EnrichmentApplyException(409, "enrichment_evidence_expired", "Track evidence expired or is unavailable. Look up the track again.");
            return item.Evidence;
        }
    }
}
