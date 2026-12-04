import { useEffect, useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, MenuItem, Stack, TextField, Typography } from '@mui/material'
import { useLogoutIfAccessDenied } from 'react-admin'
import { enrichmentClient, trackClient } from './catalog'
import type { CatalogTrack, EnrichmentLookup, SavedTrackIdentityEvidence, SonoVaultTrackIdentityEvidence } from './catalog'

type Props = {
  resource: 'artists' | 'releases'; id: string; version: string
  references: { source: string; externalId: string; trackEvidence?: SavedTrackIdentityEvidence | null }[]; onChanged: () => void
  catalogNumber?: string | null; barcode?: string | null
}

export function TrackIdentityResolution({ resource, id, version, references, onChanged, catalogNumber, barcode }: Props) {
  const [page, setPage] = useState(1)
  const [tracks, setTracks] = useState<CatalogTrack[]>([])
  const [total, setTotal] = useState(0)
  const [selected, setSelected] = useState('')
  const [evidence, setEvidence] = useState<SonoVaultTrackIdentityEvidence>()
  const [inspection, setInspection] = useState<EnrichmentLookup>()
  const [action, setAction] = useState<{ candidateId: string; remove: boolean }>()
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const logout = useLogoutIfAccessDenied()
  useEffect(() => {
    const controller = new AbortController()
    const query = new URLSearchParams({ [resource === 'artists' ? 'artistId' : 'releaseId']: id, page: String(page), pageSize: '25' })
    void trackClient.list(query, controller.signal).then(result => {
      if (!controller.signal.aborted) { setTracks(result.items); setTotal(result.total); setLoading(false) }
    }).catch(failure => {
      if (!controller.signal.aborted) { setLoading(false); setError(failure instanceof Error ? failure.message : 'Tracks could not be loaded.'); void logout(failure) }
    })
    return () => controller.abort()
  }, [resource, id, page, logout])
  function changePage(next: number) {
    setPage(next); setLoading(true); setSelected(''); setEvidence(undefined); setInspection(undefined); setError('')
  }
  const options = tracks.flatMap(track => track.placementId && track.releaseId
    ? track.externalReferences.filter(ref => ref.source.toLowerCase() === 'beatport' && /^[1-9]\d*$/.test(ref.externalId))
      .map(ref => ({ track, beatportId: ref.externalId, key: `${track.placementId}:${ref.externalId}` })) : [])
  const chosen = options.find(option => option.key === selected)
  const identities = references.filter(reference => reference.source === 'sonovault')
  async function lookup() {
    if (!chosen || busy) return
    setBusy(true); setError(''); setSuccess(''); setEvidence(undefined); setInspection(undefined)
    try { setEvidence(await enrichmentClient.trackIdentityEvidence(chosen.beatportId)) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Track lookup failed.'); void logout(failure) }
    finally { setBusy(false) }
  }
  async function inspectRelease(candidateId: string) {
    if (busy) return
    setBusy(true); setError(''); setInspection(undefined)
    try {
      const result = await enrichmentClient.releaseCandidate(id, candidateId)
      if (result.query.catalogVersion !== version) throw new Error('The release changed. Reload before reviewing this evidence.')
      setInspection(result)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Release details could not be loaded.')
      void logout(failure)
    } finally { setBusy(false) }
  }
  async function confirm() {
    if (!action || busy) return
    setBusy(true); setError(''); setSuccess('')
    try {
      if (action.remove) {
        await enrichmentClient.removeNamedIdentity(resource, id, action.candidateId, version)
        setSuccess('SonoVault identity removed; other details were preserved.')
      } else {
        if (!chosen?.track.releaseId || !chosen.track.placementId || !evidence?.evidenceId)
          throw new Error('Track evidence expired or is missing. Look up the track again.')
        const result = await enrichmentClient.acceptNamedIdentity(resource, id, action.candidateId, version, undefined, {
          evidenceId: evidence.evidenceId, releaseId: chosen.track.releaseId, placementId: chosen.track.placementId,
        })
        setSuccess(result.changed ? 'SonoVault identity and track evidence saved; other details were preserved.' : 'This identity is already linked.')
      }
      setAction(undefined); setEvidence(undefined); setInspection(undefined); onChanged()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The identity could not be changed.')
      void logout(failure)
    } finally { setBusy(false) }
  }
  const candidates = resource === 'artists'
    ? evidence?.artists.flatMap(artist => artist.reference?.source === 'sonovault'
      ? [{ id: artist.reference.externalId, description: `${artist.name} (${artist.role})` }] : []) ?? []
    : evidence?.releases.map(release => ({ id: release.id,
      description: `${release.title}${release.labelName ? ` — ${release.labelName}` : ''}` })) ?? []
  return <Stack component="section" aria-label="SonoVault track identity evidence" spacing={2}>
    <Typography component="h2" variant="h6">Resolve identity from a track</Typography>
    <Typography>Choose a catalog track with a Beatport ID. Looking it up uses at most two SonoVault requests; saving a new identity may use one more.</Typography>
    {identities.map(reference => <Stack key={reference.externalId} spacing={1}>
      <Stack direction="row" spacing={2} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
      <Typography>SonoVault ID: {reference.externalId}</Typography>
      <Button disabled={busy} onClick={() => { setError(''); setAction({ candidateId: reference.externalId, remove: true }) }}>Remove identity {reference.externalId}</Button>
      </Stack>
      {reference.trackEvidence && <Typography variant="body2">
        Track evidence: {reference.trackEvidence.catalogTitle ?? 'Untitled'}; Beatport {reference.trackEvidence.track.beatportTrackId};
        SonoVault track {reference.trackEvidence.track.sonoVaultTrackId}; catalog ISRC {reference.trackEvidence.catalogIsrc ?? 'unknown'};
        provider ISRC {reference.trackEvidence.track.isrc ?? 'unknown'}. Retrieved {reference.trackEvidence.track.retrievedAt}.
      </Typography>}
    </Stack>)}
    {loading ? <LinearProgress aria-label="Loading catalog tracks" /> : <>
      {options.length ? <TextField select label="Catalog track" value={selected} disabled={busy} onChange={event => {
        setSelected(event.target.value); setEvidence(undefined); setInspection(undefined); setError('')
      }}>
        {options.map(option => <MenuItem key={option.key} value={option.key}>
          {option.track.title ?? 'Untitled'} — {option.track.releaseTitle ?? 'Unknown release'} (Beatport {option.beatportId})
        </MenuItem>)}
      </TextField> : <Typography>No Beatport-linked track on this page.</Typography>}
      {total > 25 && <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <Button disabled={busy || page <= 1} onClick={() => changePage(page - 1)}>Previous tracks</Button>
        <Typography>Page {page} of {Math.ceil(total / 25)}</Typography>
        <Button disabled={busy || page * 25 >= total} onClick={() => changePage(page + 1)}>Next tracks</Button>
      </Stack>}
      <Button variant="outlined" disabled={!chosen || busy} onClick={() => void lookup()} sx={{ alignSelf: 'flex-start' }}>Look up selected track</Button>
    </>}
    {busy && <LinearProgress aria-label="Processing SonoVault identity" />}
    {error && <Alert severity="error">{error}</Alert>}
    {success && <Alert severity="success">{success}</Alert>}
    {evidence && <>
      <Typography>Catalog credits: {[...(chosen?.track.credits ?? []), ...(chosen?.track.recordingCredits ?? [])]
        .map(credit => `${credit.creditedName ?? credit.artistName ?? 'Unknown'} (${credit.role})`).join(', ') || 'Not recorded'}.</Typography>
      <Typography>SonoVault track {evidence.sonoVaultTrackId}: {evidence.title ?? 'Details unavailable'}; ISRC {evidence.isrc ?? 'not supplied'}.
        Catalog ISRC: {chosen?.track.isrc ?? 'not recorded'}.</Typography>
      {chosen?.track.isrc && evidence.isrc && chosen.track.isrc.toUpperCase() !== evidence.isrc.toUpperCase() &&
        <Alert severity="warning">The catalog and SonoVault ISRCs differ. Review the track identity carefully.</Alert>}
      {evidence.warnings.map(warning => <Alert key={warning} severity="warning">{warning}</Alert>)}
      {candidates.map(candidate => <Stack key={candidate.id} direction="row" spacing={2} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Typography>{candidate.description} — SonoVault {candidate.id}</Typography>
        {resource === 'releases' && <Button disabled={busy} onClick={() => void inspectRelease(candidate.id)}>
          Inspect release editions {candidate.id} (1 SonoVault request)
        </Button>}
        <Button disabled={busy || !evidence.evidenceId} onClick={() => { setError(''); setAction({ candidateId: candidate.id, remove: false }) }}>
          Save identity {candidate.id}
        </Button>
      </Stack>)}
      {inspection && <Stack spacing={1}>
        <Typography>Catalog Beatport release IDs: {references.filter(reference => reference.source === 'beatport').map(reference => reference.externalId).join(', ') || 'not recorded'};
          catalog number: {catalogNumber ?? 'not recorded'}; barcode: {barcode ?? 'not recorded'}.</Typography>
        <Typography>Provider editions for SonoVault {inspection.query.lookupCandidateId ?? 'release'} (one additional SonoVault request):</Typography>
        {inspection.warnings.map(warning => <Alert key={warning} severity="warning">{warning}</Alert>)}
        {inspection.candidates.flatMap(candidate => candidate.metadata.releaseDetails?.editions ?? []).map(edition =>
          <Typography key={edition.id}>{edition.title ?? 'Untitled'}; {edition.source}: {edition.externalId};
            catalog number: {edition.catalogNumber ?? 'not supplied'}; barcode: {edition.barcode ?? 'not supplied'}.</Typography>)}
        {!inspection.candidates.some(candidate => candidate.metadata.releaseDetails?.editions.length) &&
          <Typography>No provider editions supplied. Absence is not a mismatch.</Typography>}
      </Stack>}
    </>}
    <Dialog open={action !== undefined} onClose={() => { if (!busy) setAction(undefined) }}>
      <DialogTitle>{action?.remove ? 'Remove SonoVault identity?' : 'Save SonoVault identity?'}</DialogTitle>
      <DialogContent>
        <Typography>{action?.remove ? 'Remove' : 'Save'} ID {action?.candidateId}. Existing names, credits and other metadata will be preserved.</Typography>
        {!action?.remove && resource === 'releases' && <Alert severity="warning">The provider release is representative and may not be this catalog edition or compilation.</Alert>}
        {error && <Alert severity="error">{error}</Alert>}
      </DialogContent>
      <DialogActions><Button disabled={busy} onClick={() => setAction(undefined)}>Cancel</Button>
        <Button disabled={busy} onClick={() => void confirm()}>{action?.remove ? 'Remove identity' : 'Save identity'}</Button></DialogActions>
    </Dialog>
  </Stack>
}
