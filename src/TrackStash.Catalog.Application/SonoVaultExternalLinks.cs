using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using TrackStash.Core.Storage;

namespace TrackStash.Catalog.Application;

internal static class SonoVaultExternalLinks
{
    internal static bool Valid(EnrichmentExternalLink link)
    {
        if (string.IsNullOrWhiteSpace(link.ExternalId) || link.ExternalId.Length > 200 ||
            link.Url is null || link.Url.Length > 2000 ||
            !Uri.TryCreate(link.Url, UriKind.Absolute, out var url) || url.Scheme != "https" ||
            !string.IsNullOrEmpty(url.UserInfo)) return false;
        var host = link.Source switch
        {
            "spotify" => "spotify.com", "beatport" => "beatport.com", "discogs" => "discogs.com",
            "musicbrainz" or "musicbrainz-release" or "musicbrainz-release-group" => "musicbrainz.org",
            "applemusic" => "music.apple.com", "tidal" => "tidal.com", "youtube" => "youtube.com",
            _ => null
        };
        return host is not null && (url.Host == host || url.Host.EndsWith("." + host, StringComparison.Ordinal));
    }

    internal static IReadOnlyList<EnrichmentExternalLink> ForRelease(EnrichmentReleaseDetails details)
    {
        var links = new List<EnrichmentExternalLink>();
        void Add(string source, string id, string? url)
        {
            if (url is not null) links.Add(new(source, id, url));
        }
        string? Url(string source, string id) => source switch
        {
            "musicbrainz" or "musicbrainz-release" when Guid.TryParseExact(id, "D", out _) => $"https://musicbrainz.org/release/{id}",
            "musicbrainz-release-group" when Guid.TryParseExact(id, "D", out _) => $"https://musicbrainz.org/release-group/{id}",
            "discogs" when Regex.IsMatch(id, "^[1-9][0-9]*$") => $"https://www.discogs.com/release/{id}",
            "beatport" when Regex.IsMatch(id, "^[1-9][0-9]*$") => $"https://www.beatport.com/release/-/{id}",
            "spotify" when Regex.IsMatch(id, "^[A-Za-z0-9]{22}$") => $"https://open.spotify.com/album/{id}",
            "applemusic" when Regex.IsMatch(id, "^[1-9][0-9]*$") => $"https://music.apple.com/album/{id}",
            "tidal" when Regex.IsMatch(id, "^[1-9][0-9]*$") => $"https://tidal.com/browse/album/{id}",
            _ => null
        };
        foreach (var edition in details.Editions) Add(edition.Source, edition.ExternalId, Url(edition.Source, edition.ExternalId));
        foreach (var id in details.MusicBrainzReleaseIds ?? []) Add("musicbrainz-release", id, Url("musicbrainz-release", id));
        foreach (var id in details.MusicBrainzReleaseGroupIds ?? []) Add("musicbrainz-release-group", id, Url("musicbrainz-release-group", id));
        return links.DistinctBy(link => link.Url).ToArray();
    }

    internal static IReadOnlyList<EnrichmentExternalLink>? Stored(EntityReference reference)
    {
        if (reference.Source != "sonovault" || reference.PayloadJson is null) return null;
        using var document = JsonDocument.Parse(reference.PayloadJson);
        if (!document.RootElement.TryGetProperty("ExternalLinks", out var value)) return null;
        var links = value.Deserialize<EnrichmentExternalLink[]>()
            ?? throw new InvalidDataException("Stored SonoVault links are invalid.");
        if (links.Any(link => !Valid(link))) throw new InvalidDataException("Stored SonoVault links are invalid.");
        return links;
    }

    internal static string Payload(EntityReference reference, IReadOnlyList<EnrichmentExternalLink> links,
        string reviewId, string? editionId)
    {
        var payload = reference.PayloadJson is null ? new JsonObject()
            : JsonNode.Parse(reference.PayloadJson) as JsonObject
                ?? throw new InvalidDataException("Stored SonoVault provenance is not an object.");
        payload["ReviewId"] = reviewId;
        payload["EditionId"] = editionId;
        payload["ExternalLinks"] = JsonSerializer.SerializeToNode(
            (Stored(reference) ?? []).Concat(links).DistinctBy(link => link.Url).ToArray());
        return payload.ToJsonString();
    }
}
