import { useEffect, useRef, useState } from 'react'
import { Alert, Box, Button, LinearProgress, MenuItem, Stack, TextField, Typography } from '@mui/material'
import { HttpError, useLogoutIfAccessDenied } from 'react-admin'
import { Link } from 'react-router-dom'
import { artistClient, releaseClient, remoteInventoryClient } from './catalog'
import type { CatalogArtist, CatalogRelease, GroupPage, PseudoReleaseOutcome, ReleaseDetail, ReleaseTrack, RemoteInventoryPage, RemoteMatchProposal, RemotePseudoRequest } from './catalog'

const recoveryKey = 'trackstash.remotePseudo.pending'
type Row = { item: RemoteInventoryPage['items'][number]; proposal: RemoteMatchProposal }
type Choice = { mode: string; title: string; mix: string; artist: string; artistId: string }

export function RemotePseudoRelease({ rows, disabled, onBusy, onSaved }: {
  rows: Row[]; disabled: boolean; onBusy: (busy: boolean) => void; onSaved: () => void
}) {
  const [title, setTitle] = useState(rows[0]?.item.release ?? rows[0]?.item.album ?? '')
  const [catalogNumber, setCatalogNumber] = useState('NO CAT')
  const [existing, setExisting] = useState(false)
  const [releaseQuery, setReleaseQuery] = useState(rows[0]?.item.release ?? rows[0]?.item.album ?? '')
  const [results, setResults] = useState<GroupPage<CatalogRelease>>()
  const [release, setRelease] = useState<ReleaseDetail>()
  const [trackPage, setTrackPage] = useState<GroupPage<ReleaseTrack>>()
  const [releaseTracks, setReleaseTracks] = useState<ReleaseTrack[]>([])
  const [choices, setChoices] = useState<Choice[]>(rows.map(({ item, proposal }, index) => ({
    mode: proposal.linkedRecordingId
      ? (() => {
          const prior = rows.findIndex((row, i) => i < index && row.proposal.linkedRecordingId === proposal.linkedRecordingId)
          return prior >= 0 ? `copy:${prior + 1}` : `recording:${proposal.linkedRecordingId}`
        })() : 'new',
    title: item.title ?? '', mix: item.mix ?? '', artist: item.artist ?? '', artistId: '',
  })))
  const [artists, setArtists] = useState<Record<number, CatalogArtist[]>>({})
  const [recovery, setRecovery] = useState<RemotePseudoRequest | undefined>(() => {
    const saved = sessionStorage.getItem(recoveryKey)
    return saved ? JSON.parse(saved) as RemotePseudoRequest : undefined
  })
  const [outcome, setOutcome] = useState<PseudoReleaseOutcome>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef<AbortController | undefined>(undefined)
  const logout = useLogoutIfAccessDenied()
  useEffect(() => () => pending.current?.abort(), [])
  function update(index: number, patch: Partial<Choice>) {
    setChoices(current => current.map((choice, i) => i === index ? { ...choice, ...patch } : choice))
  }
  async function action(task: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller; setBusy(true); onBusy(true); setError('')
    try { await task(controller.signal) }
    catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : 'Adding device media failed.')
        void logout(failure)
      }
    } finally { if (pending.current === controller) { pending.current = undefined; setBusy(false); onBusy(false) } }
  }
  async function save(request: RemotePseudoRequest, signal: AbortSignal) {
    sessionStorage.setItem(recoveryKey, JSON.stringify(request)); setRecovery(request)
    let result: PseudoReleaseOutcome
    try { result = await remoteInventoryClient.createPseudoRelease(request, signal) }
    catch (failure) {
      if (failure instanceof HttpError && failure.status >= 400 && failure.status < 500 && failure.status !== 429) {
        sessionStorage.removeItem(recoveryKey); setRecovery(undefined)
      }
      throw failure
    }
    if (signal.aborted) return
    sessionStorage.removeItem(recoveryKey); setRecovery(undefined); setOutcome(result); onSaved()
  }
  const locked = disabled || busy || !!recovery || !!outcome
  const valid = (existing ? !!release : !!title.trim() && rows.every(row => !row.proposal.linkedRecordingId)) && rows.length > 0 && choices.every(choice =>
    (choice.mode !== 'new' || !!choice.title.trim()) &&
    (!choice.mode.startsWith('copy:') || !choices[Number(choice.mode.slice(5)) - 1]?.mode.startsWith('copy:')))
  async function loadTracks(id: string, page: number, signal: AbortSignal) {
    const result = await releaseClient.tracks(id, page, signal)
    if (signal.aborted) return
    setTrackPage(result)
    setReleaseTracks(current => [...current.filter(track => !result.items.some(item => item.placementId === track.placementId)), ...result.items])
  }
  async function searchReleases(page: number, signal: AbortSignal) {
    const found = await releaseClient.list(new URLSearchParams({ q: releaseQuery.trim(), page: String(page), pageSize: '25' }), signal)
    if (!signal.aborted) setResults(found)
  }
  function clearRecordingChoices() {
    setChoices(current => current.map((choice, index) => rows[index].proposal.linkedRecordingId
      ? choice : { ...choice, mode: 'new' }))
  }
  return <Box component="section" aria-label="Device pseudo release">
    <Alert severity="warning">Uses uploaded scanner snapshots only. Device files and audio are not freshly verified.
      All selected tracks and links are saved together. Existing releases must have Not on Label as their primary label.</Alert>
    {!existing && rows.some(row => row.proposal.linkedRecordingId) &&
      <Alert severity="info">Already matched files can only be added to an existing pseudo release; their Recording links are preserved.</Alert>}
    {error && <Alert severity="error">{error}</Alert>}
    {busy && <LinearProgress aria-label="Creating device pseudo release" />}
    {recovery && <Alert severity="warning">A previous request may have saved. Retry the same operation before creating another.
      <Button disabled={busy || disabled} onClick={() => void action(signal => save(recovery, signal))}>Retry device pseudo release</Button>
      <Button disabled={busy || disabled} onClick={() => { sessionStorage.removeItem(recoveryKey); setRecovery(undefined) }}>
        Forget recovery pointer (does not undo a saved release)
      </Button>
    </Alert>}
    {outcome && <Alert severity="success">{outcome.mediaFiles} uploaded records processed. <Link
      to={`/releases/${encodeURIComponent(outcome.releaseId)}/show`}>View pseudo release</Link></Alert>}
    <Stack spacing={2} sx={{ mt: 2 }}>
      <TextField select label="Pseudo release action" value={existing ? 'existing' : 'new'} disabled={locked}
        onChange={event => { setExisting(event.target.value === 'existing'); setRelease(undefined); setResults(undefined); setReleaseTracks([]); setTrackPage(undefined); clearRecordingChoices() }}>
        <MenuItem value="new">Create a new pseudo release</MenuItem>
        <MenuItem value="existing">Add to an existing pseudo release</MenuItem>
      </TextField>
      {existing ? <>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          <TextField label="Search existing pseudo releases" value={releaseQuery} disabled={locked}
            onChange={event => { setReleaseQuery(event.target.value); setResults(undefined); setRelease(undefined); setReleaseTracks([]); setTrackPage(undefined); clearRecordingChoices() }} />
          <Button disabled={locked} onClick={() => void action(signal => searchReleases(1, signal))}>Search releases</Button>
        </Stack>
        {results && <>
          <Typography>Showing releases with primary label Not on Label, page {results.page} of {Math.max(1, Math.ceil(results.total / results.pageSize))}.</Typography>
          {results.items.filter(item => item.labelName?.trim().toLowerCase() === 'not on label').map(item =>
            <Button key={item.id} disabled={locked} onClick={() => void action(async signal => {
              const chosen = await releaseClient.get(item.id, signal)
              if (signal.aborted) return
              setRelease(chosen); setReleaseTracks([]); setTrackPage(undefined); clearRecordingChoices()
              await loadTracks(item.id, 1, signal)
            })}>Choose {item.title ?? 'Untitled'} ({item.catalogNumber ?? 'No catalog number'})</Button>)}
          <Stack direction="row">
            <Button disabled={locked || results.page <= 1} onClick={() => void action(signal => searchReleases(results.page - 1, signal))}>Previous releases</Button>
            <Button disabled={locked || results.page * results.pageSize >= results.total} onClick={() => void action(signal => searchReleases(results.page + 1, signal))}>Next releases</Button>
          </Stack>
        </>}
        {release && <>
          <Alert severity="info">Selected: {release.title ?? 'Untitled'}. Existing tracks are kept; new tracks are appended.
            Choosing an existing track links a copy without adding a duplicate placement.</Alert>
          {trackPage && <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography>Release tracks page {trackPage.page} of {Math.max(1, Math.ceil(trackPage.total / trackPage.pageSize))}.</Typography>
            <Button disabled={locked || trackPage.page <= 1} onClick={() => void action(signal => loadTracks(release.id, trackPage.page - 1, signal))}>Previous release tracks</Button>
            <Button disabled={locked || trackPage.page * trackPage.pageSize >= trackPage.total} onClick={() => void action(signal => loadTracks(release.id, trackPage.page + 1, signal))}>Next release tracks</Button>
          </Stack>}
        </>}
      </> : <>
      <TextField label="Device pseudo release title" value={title} disabled={locked}
        onChange={event => setTitle(event.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
      <TextField label="Device pseudo catalog number" value={catalogNumber} disabled={locked}
        onChange={event => setCatalogNumber(event.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
      </>}
      {rows.map(({ item, proposal }, index) => {
        const choice = choices[index]
        return <Box key={`${item.ownerId}/${item.deviceId}/${item.mediaFileId}`}>
          <Typography>{item.title ?? 'Untitled'} — {item.artist ?? 'Unknown Artist'} ({item.deviceId}, media {item.mediaFileId})</Typography>
          <TextField select fullWidth label={`Device pseudo track ${index + 1}`} value={choice.mode} disabled={locked || !!proposal.linkedRecordingId}
            onChange={event => update(index, { mode: event.target.value })}>
            <MenuItem value="new">Create a new Recording</MenuItem>
            {proposal.linkedRecordingId && choice.mode.startsWith('recording:') &&
              !releaseTracks.some(track => track.recordingId === proposal.linkedRecordingId) &&
              !proposal.candidates.some(candidate => candidate.recordingId === proposal.linkedRecordingId) &&
              <MenuItem value={`recording:${proposal.linkedRecordingId}`}>Already matched Recording ({proposal.linkedRecordingId})</MenuItem>}
            {releaseTracks.filter((track, i) => releaseTracks.findIndex(item => item.recordingId === track.recordingId) === i).map(track => <MenuItem key={track.recordingId} value={`recording:${track.recordingId}`}>
              Release track: {track.title ?? 'Untitled'} {track.mixName ?? ''} — {track.recordingCredits.filter(credit => credit.role === 'primary')
                .map(credit => credit.creditedName ?? credit.artistName).filter(Boolean).join(', ') || 'Unknown Artist'}
            </MenuItem>)}
            {proposal.candidates.filter(candidate => !releaseTracks.some(track => track.recordingId === candidate.recordingId)).map(candidate => <MenuItem key={candidate.recordingId} value={`recording:${candidate.recordingId}`}>
              Existing: {candidate.title} {candidate.mix} — {candidate.status} ({candidate.recordingId})
            </MenuItem>)}
            {choices.slice(0, index).map((prior, i) => !prior.mode.startsWith('copy:') &&
              <MenuItem key={i} value={`copy:${i + 1}`}>Another copy of track {i + 1}</MenuItem>)}
          </TextField>
          {choice.mode.startsWith('recording:') && <Alert severity="warning">The existing Recording is reused without changing its metadata.
            Confirm the version and Artist match this file.</Alert>}
          {choice.mode === 'new' && <Stack spacing={1} sx={{ mt: 1 }}>
            <TextField label={`Device track title ${index + 1}`} value={choice.title} disabled={locked}
              onChange={event => update(index, { title: event.target.value })} slotProps={{ htmlInput: { maxLength: 200 } }} />
            <TextField label={`Device track mix ${index + 1}`} value={choice.mix} disabled={locked}
              onChange={event => update(index, { mix: event.target.value })} slotProps={{ htmlInput: { maxLength: 200 } }} />
            <TextField label={`Device track Artist ${index + 1}`} value={choice.artist} disabled={locked || !!choice.artistId}
              onChange={event => update(index, { artist: event.target.value })} slotProps={{ htmlInput: { maxLength: 200 } }}
              helperText="A new Artist is created if supplied. Identical new names in this batch share one identity." />
            <Button disabled={locked || !choice.artist.trim()} onClick={() => void action(async signal => {
              const found = await artistClient.list(new URLSearchParams({ q: choice.artist.trim(), page: '1', pageSize: '25' }), signal)
              setArtists(current => ({ ...current, [index]: found.items }))
            })}>Find existing Artist for device track {index + 1}</Button>
            {artists[index] && <TextField select label={`Device Artist choice ${index + 1}`} value={choice.artistId} disabled={locked}
              onChange={event => update(index, { artistId: event.target.value })}>
              <MenuItem value="">Create new Artist / no Artist</MenuItem>
              {artists[index].map(artist => <MenuItem key={artist.id} value={artist.id}>{artist.name} ({artist.id})</MenuItem>)}
            </TextField>}
          </Stack>}
        </Box>
      })}
      <Button variant="contained" disabled={locked || !valid} onClick={() => {
        const request: RemotePseudoRequest = { operationId: crypto.randomUUID().replaceAll('-', ''), title: title.trim(),
          catalogNumber: catalogNumber.trim() || null, ...(release && existing ? { releaseId: release.id, releaseVersion: release.version } : {}),
          items: rows.map(({ proposal }, index) => {
            const choice = choices[index]
            const prior = choice.mode.startsWith('recording:')
              ? choices.findIndex((other, i) => i < index && other.mode === choice.mode) : -1
            return { key: proposal.key, version: proposal.version,
              recordingId: choice.mode.startsWith('recording:') && prior < 0 ? choice.mode.slice(10) : null,
              copyOfIndex: prior >= 0 ? prior + 1 : choice.mode.startsWith('copy:') ? Number(choice.mode.slice(5)) : null,
              title: choice.mode === 'new' ? choice.title.trim() : null,
              mix: choice.mode === 'new' ? choice.mix.trim() || null : null,
              artistId: choice.mode === 'new' ? choice.artistId || null : null,
              newArtist: choice.mode === 'new' && !choice.artistId ? choice.artist.trim() || null : null }
          }) }
        void action(signal => save(request, signal))
      }}>{existing ? 'Add device media to selected pseudo release' : 'Create device pseudo release and link records'}</Button>
    </Stack>
  </Box>
}
