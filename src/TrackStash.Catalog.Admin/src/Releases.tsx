import { useEffect, useState } from 'react'
import LanguageIcon from '@mui/icons-material/Language'
import { Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, ButtonBase, Chip, Divider, IconButton, SvgIcon, Tooltip, LinearProgress, MenuItem, Stack, Tab, Tabs, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material'
import type { ReactNode } from 'react'
import AlbumIcon from '@mui/icons-material/Album'
import CameraAltIcon from '@mui/icons-material/CameraAlt'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import { Title, useAuthenticated, useLogoutIfAccessDenied } from 'react-admin'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { releaseClient } from './catalog'
import type { CatalogRelease, GroupPage, ReleaseCredit, ReleaseDetail } from './catalog'
import { ReleaseMediaGroups } from './MediaReleaseLink'
import { ArtworkImage, ArtworkPanel } from './LabelArtwork'
import { ArtistCreditName } from './Artists'
import { siBeatport } from 'simple-icons'
import { releaseLinks, linkPresentation } from './labelPresentation'
import { LocalTrackList } from './TrackList'
import { NamedEntityEnrichment } from './RecordingEnrichment'
import { TrackIdentityResolution } from './TrackIdentityResolution'
import { MusicalMetadata } from './MusicalMetadata'
import { ReleaseMediaSearch } from './ReleaseMediaSearch'

function Pager({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  return <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', my: 2, flexWrap: 'wrap' }}>
    <Button disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous page</Button>
    <Typography>Page {page}; {total} results</Typography>
    <Button disabled={page * 25 >= total} onClick={() => onPage(page + 1)}>Next page</Button>
  </Stack>
}
function ReleasePage({ page, search, labelId, media, sort, onPage }: { page: number; search: string; labelId?: string; media: string; sort: string; onPage: (page: number) => void }) {
  const [data, setData] = useState<GroupPage<CatalogRelease>>()
  const [error, setError] = useState('')
  const logout = useLogoutIfAccessDenied()
  useEffect(() => {
    const controller = new AbortController()
    const query = new URLSearchParams({ page: String(page), pageSize: '25', q: search })
    if (labelId) query.set('labelId', labelId)
    if (media) query.set('media', media)
    const [sortField, order] = sort.split('_')
    if (sortField) query.set('sort', sortField)
    if (order) query.set('order', order)
    void releaseClient.list(query, controller.signal).then(result => {
      if (!controller.signal.aborted) setData(result)
    }).catch(failure => {
      if (!controller.signal.aborted) { setError(failure instanceof Error ? failure.message : 'Releases could not be loaded.'); void logout(failure) }
    })
    return () => controller.abort()
  }, [page, search, labelId, media, sort, logout])
  if (error) return <Alert severity="error">{error}</Alert>
  if (!data) return <LinearProgress aria-label="Loading catalog releases" />
  return <>
    {!data.total && <Typography>No catalog releases match this view.</Typography>}
    <Pager page={page} total={data.total} onPage={onPage} />
    <Box sx={{ overflowX: 'auto', width: '100%', minWidth: 0, contain: 'inline-size' }}>
      <Table aria-label={labelId ? 'Label releases' : 'Catalog releases'}>
        <TableHead><TableRow><TableCell>Release</TableCell><TableCell>{labelId ? 'Primary artist' : 'Label'}</TableCell><TableCell>Catalog number</TableCell><TableCell>Publish date</TableCell><TableCell>Linked tracks</TableCell></TableRow></TableHead>
        <TableBody>{data.items.map(release => <TableRow key={release.id} hover>
          <TableCell><Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
            {release.coverAssetId
              ? <Link aria-label={`View ${release.title ?? 'untitled release'}`} to={`/releases/${encodeURIComponent(release.id)}/show`}>
                <ArtworkImage assetId={release.coverAssetId} caption={`${release.title ?? 'Release'} cover thumbnail`} size={40} />
              </Link>
              : <Box sx={{ width: 40, height: 40, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: 'action.hover', borderRadius: 1 }}><AlbumIcon color="disabled" /></Box>}
            <Link to={`/releases/${encodeURIComponent(release.id)}/show`}>{release.title ?? 'Untitled release'}</Link>
          </Stack></TableCell>
          <TableCell>{labelId
            ? release.primaryArtists.length ? release.primaryArtists.map((credit, index) =>
              <span key={`${credit.artistId}:${index}`}>{index > 0 && ', '}<ArtistCreditName credit={credit} /></span>) : 'Not recorded'
            : release.labelId ? <Link to={`/labels/${encodeURIComponent(release.labelId)}/show`}>{release.labelName ?? release.labelId}</Link> : 'Not recorded'}</TableCell>
          <TableCell>{release.catalogNumber ?? 'Not recorded'}</TableCell><TableCell>{release.publishDate ?? 'Unknown'}</TableCell><TableCell>{release.placementCount ? `${release.coveredPlacementCount} / ${release.placementCount}` : 'No tracks'}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </Box>
    <Pager page={page} total={data.total} onPage={onPage} />
  </>
}
export function LabelReleases({ labelId }: { labelId: string }) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [media, setMedia] = useState('')
  const [sort, setSort] = useState('title')
  return <Stack spacing={2}>
    <TextField label="Search label releases" value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}
      slotProps={{ htmlInput: { maxLength: 200 } }} />
    <ReleaseControls media={media} sort={sort} onMedia={value => { setMedia(value); setPage(1) }} onSort={value => { setSort(value); setPage(1) }} />
    <ReleasePage key={`${labelId}:${page}:${search}:${media}:${sort}`} page={page} search={search} labelId={labelId} media={media} sort={sort} onPage={setPage} />
  </Stack>
}
function ReleaseControls({ media, sort, onMedia, onSort }: { media: string; sort: string; onMedia: (value: string) => void; onSort: (value: string) => void }) {
  return <>
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
      <TextField select label="Media coverage" value={media} onChange={e => onMedia(e.target.value)}>
        <MenuItem value="">All releases</MenuItem><MenuItem value="none">No tracks linked</MenuItem>
        <MenuItem value="partial">Some tracks linked</MenuItem><MenuItem value="complete">All tracks linked</MenuItem>
        <MenuItem value="no-tracks">No catalog tracks</MenuItem>
      </TextField>
      <TextField select label="Sort releases" value={sort} onChange={e => onSort(e.target.value)}>
        <MenuItem value="title">Title A–Z</MenuItem><MenuItem value="title_desc">Title Z–A</MenuItem>
        <MenuItem value="date_desc">Newest first</MenuItem><MenuItem value="date_asc">Oldest first</MenuItem>
        <MenuItem value="catalog">Catalog number</MenuItem><MenuItem value="missing_desc">Most missing tracks first</MenuItem>
        <MenuItem value="missing_asc">Fewest missing tracks first</MenuItem>
      </TextField>
    </Stack>
    <Typography variant="caption" color="text.secondary">Coverage counts catalog track placements with linked media. Historical scanner links do not verify current file availability.</Typography>
  </>
}
export function ReleaseList() {
  const { isPending } = useAuthenticated()
  const [params, setParams] = useSearchParams()
  const search = params.get('q') ?? ''
  const labelId = params.get('labelId') ?? undefined
  const mediaValue = params.get('media') ?? ''
  const media = ['', 'none', 'partial', 'complete', 'no-tracks'].includes(mediaValue) ? mediaValue : ''
  const sortValue = params.get('sort') ?? 'title'
  const sort = ['title', 'title_desc', 'date_desc', 'date_asc', 'catalog', 'missing_desc', 'missing_asc'].includes(sortValue) ? sortValue : 'title'
  const value = Number(params.get('page') ?? 1)
  const page = Number.isSafeInteger(value) && value > 0 ? value : 1
  function change(field: string, value: string) {
    const next = new URLSearchParams(params); next.set(field, value)
    if (field !== 'page') next.set('page', '1')
    setParams(next, { replace: true })
  }
  return <Stack spacing={2} sx={{ p: 3 }}>
    <Title title="Releases" /><Typography component="h1" variant="h4">Releases</Typography>
    <Typography>Canonical releases and track placements, independent of purchased tracks or media files.</Typography>
    <TextField label="Search releases" value={search} onChange={e => change('q', e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
    <ReleaseControls media={media} sort={sort} onMedia={value => change('media', value)} onSort={value => change('sort', value)} />
    {labelId && <Alert severity="info" action={<Button onClick={() => { const next = new URLSearchParams(params); next.delete('labelId'); next.set('page', '1'); setParams(next) }}>Clear label filter</Button>}>Filtered to label {labelId}</Alert>}
    {!isPending && <ReleasePage key={`${page}:${search}:${labelId}:${media}:${sort}`} page={page} search={search} labelId={labelId} media={media} sort={sort} onPage={p => change('page', String(p))} />}
  </Stack>
}
function Credits({ items }: { items: ReleaseCredit[] }) {
  return items.length ? <ul>{items.map((credit, index) => <li key={index}>
    <ArtistCreditName credit={credit} showStatus={false} /> - {credit.role}
    {credit.creditedName && credit.artistName && credit.creditedName !== credit.artistName && ` (canonical: ${credit.artistName})`}
    {credit.identityStatus === 'unresolved_compound' && ' [unresolved compound]'}
  </li>)}</ul> : <Typography color="text.secondary">No credits recorded in this scope.</Typography>
}
function ReleaseTabs({ id, title, children, revision, onMediaSaved }: { id: string; title: string | null; children: ReactNode; revision: number; onMediaSaved: () => void }) {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'Details' ? 'Details' : 'Tracks'
  const [visited, setVisited] = useState([tab])
  if (!visited.includes(tab)) setVisited([...visited, tab])
  return <Box sx={{ minWidth: 0, width: '100%' }}>
    <Tabs value={tab} onChange={(_, value: string) => setParams(current => {
      const next = new URLSearchParams(current); next.set('tab', value); return next
    })} aria-label="Release content" variant="scrollable" scrollButtons="auto"
      sx={{ minWidth: 0, maxWidth: '100%' }}>
      {['Tracks', 'Details'].map(name => <Tab key={name} value={name} label={name}
        id={`release-tab-${name}`} aria-controls={`release-panel-${name}`} />)}
    </Tabs>
    {['Tracks', 'Details'].map(name => <Box key={name} role="tabpanel" hidden={tab !== name}
      id={`release-panel-${name}`} aria-labelledby={`release-tab-${name}`} sx={{ py: 3, minWidth: 0 }}>
      {(tab === name || visited.includes(name)) && (name === 'Tracks'
        ? <Stack spacing={2}>
          <ReleaseMediaSearch id={id} title={title} onSaved={onMediaSaved} />
          <LocalTrackList key={`${id}:${revision}`} filter={{ releaseId: id }} context="release" label="Catalog release tracks" />
        </Stack>
        : children)}
    </Box>)}
  </Box>
}
function Detail({ id }: { id: string }) {
  const [revision, setRevision] = useState(0)
  const [data, setData] = useState<ReleaseDetail>()
  const [error, setError] = useState('')
  const logout = useLogoutIfAccessDenied()
  useEffect(() => {
    const controller = new AbortController()
    void releaseClient.get(id, controller.signal).then(result => { if (!controller.signal.aborted) setData(result) }).catch(failure => {
      if (!controller.signal.aborted) { setError(failure instanceof Error ? failure.message : 'Release could not be loaded.'); void logout(failure) }
    })
    return () => controller.abort()
  }, [id, logout, revision])
  if (error) return <Alert severity="error">{error}</Alert>
  if (!data) return <LinearProgress aria-label="Loading catalog release" />
  return <ArtworkPanel key={data.id} id={data.id} name={data.title} version={data.version} release>{(artwork, gallery) => {
    const preferredCover = artwork.gallery?.items.find(item => item.isPreferred && item.role === 'cover')
    return <Stack spacing={3} sx={{ mt: 2, minWidth: 0 }}>
    <Title title={data.title ?? 'Release'} />
    <Stack component="header" direction={{ xs: 'column', sm: 'row' }} spacing={3} sx={{ alignItems: 'flex-start' }}>
      <Box sx={{ width: 240, maxWidth: '100%', flexShrink: 0 }}>
        <Tooltip title="Change release cover and gallery"><span><ButtonBase aria-label="Change release artwork" disabled={artwork.busy} onClick={artwork.manage}
          sx={{ position: 'relative', width: 240, maxWidth: '100%', borderRadius: 2, overflow: 'hidden',
            '& .cover-action': { opacity: 0 },
            '&:hover .cover-action, &.Mui-focusVisible .cover-action': { opacity: 1 },
            '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
            '@media (hover: none)': { '& .cover-action': { opacity: 1 } } }}>
        {preferredCover ?
          <ArtworkImage assetId={preferredCover.assetId} caption={`${data.title ?? 'Release'} cover`} size={240} />
          : <Stack sx={{ width: 240, maxWidth: '100%', height: 240, bgcolor: 'action.hover', borderRadius: 2, justifyContent: 'center', alignItems: 'center' }} spacing={1}>
            <AlbumIcon sx={{ fontSize: 80 }} color="disabled" />
            <Typography color="text.secondary">{artwork.error ? 'Cover unavailable' : artwork.gallery ? 'No preferred cover' : 'Loading cover...'}</Typography>
          </Stack>}
          <Box className="cover-action" sx={{ position: 'absolute', right: 8, bottom: 8, p: 1,
            display: 'flex', borderRadius: '50%', bgcolor: 'background.paper', color: 'text.primary', boxShadow: 2 }}>
            <CameraAltIcon />
          </Box>
        </ButtonBase></span></Tooltip>
        {artwork.error && <Alert severity="warning">{artwork.error}</Alert>}
      </Box>
      <Stack spacing={2} sx={{ minWidth: 0, maxWidth: '100%', width: { xs: '100%', sm: 'auto' } }}>
        <Chip label="Release" variant="outlined" size="small" sx={{ alignSelf: 'flex-start' }} />
        <Typography component="h1" variant="h3" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{data.title ?? 'Untitled release'}</Typography>
        <Stack direction="row" useFlexGap spacing={1} sx={{ flexWrap: 'wrap' }}>{releaseLinks(data).map(link => <Tooltip key={link.url} title={`Open ${linkPresentation(link).label} in a new tab`}>
          <IconButton component="a" href={link.url} target="_blank" rel="noopener noreferrer" aria-label={linkPresentation(link).label}>
            {linkPresentation(link).service === 'Beatport'
              ? <SvgIcon viewBox="0 0 24 24"><path d={siBeatport.path} /></SvgIcon> : <LanguageIcon />}
          </IconButton>
        </Tooltip>)}</Stack>
        <Stack direction="row" useFlexGap spacing={1} sx={{ flexWrap: 'wrap' }}>{data.labels.map(label =>
          <Link key={label.id} to={`/labels/${encodeURIComponent(label.id)}/show`}>{label.name ?? label.id}{label.isPrimary ? ' (primary label)' : ''}</Link>)}</Stack>
        <Typography>Catalog number: {data.catalogNumber ?? 'Unknown'}; UPC: {data.upc ?? 'Unknown'}</Typography>
        <Typography>Publish date: {data.publishDate ?? 'Unknown'}; new release date: {data.newReleaseDate ?? 'Unknown'}</Typography>
        <MusicalMetadata metadata={data.musicalMetadata} />
        <Box><Typography component="h2" variant="h6">Release credits</Typography><Credits items={data.credits} /></Box>
      </Stack>
    </Stack>
    <Divider />
    <ReleaseTabs key={data.id} id={data.id} title={data.title} revision={revision} onMediaSaved={() => setRevision(value => value + 1)}>
    <Stack spacing={3} sx={{ minWidth: 0 }}>
    {gallery}
    <ReleaseMediaGroups key={`media:${data.id}:${revision}`} id={data.id} />
    {!!releaseLinks(data).length && <Stack component="section" aria-label="Provider links" spacing={1}>
      <Typography component="h2" variant="h6">Provider links</Typography>
      {releaseLinks(data).map(link => <Button key={link.url} component="a" href={link.url}
        target="_blank" rel="noopener noreferrer" sx={{ alignSelf: 'flex-start' }}>
        Open {linkPresentation(link).label}
      </Button>)}
    </Stack>}
    <TrackIdentityResolution key={data.id} resource="releases" id={data.id} version={data.version} references={data.externalReferences}
      catalogNumber={data.catalogNumber} barcode={data.upc}
      onChanged={() => setRevision(value => value + 1)} />
    <NamedEntityEnrichment id={data.id} resource="releases"
      identityCount={data.externalReferences.filter(reference => reference.source === 'sonovault').length}
      onApplied={() => setRevision(value => value + 1)} />
    <Accordion><AccordionSummary expandIcon={<ExpandMoreIcon />}><Typography>Details and provider identities</Typography></AccordionSummary>
      <AccordionDetails>
        <Typography sx={{ overflowWrap: 'anywhere' }}>Catalog ID: {data.id}</Typography>
        {data.externalReferences.map(r => <Typography key={`${r.source}:${r.externalId}`}>{r.source}: {r.externalId}{r.isPrimary ? ' (primary)' : ''}</Typography>)}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>Catalog metadata only. Track placements do not establish purchases, media availability or NAS backup coverage.</Typography>
      </AccordionDetails>
    </Accordion>
    </Stack>
    </ReleaseTabs>
  </Stack>
  }}</ArtworkPanel>
}
export function ReleaseShow() {
  const { id } = useParams()
  const { isPending } = useAuthenticated()
  return <Box sx={{ p: 3, minWidth: 0, width: '100%', contain: 'inline-size' }}><Link to="/releases">All releases</Link>
    {!isPending && id && <Detail key={id} id={id} />}
  </Box>
}
