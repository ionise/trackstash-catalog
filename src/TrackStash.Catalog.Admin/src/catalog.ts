import { HttpError } from 'react-admin'
import type { AuthProvider, DataProvider, GetOneParams, GetManyParams, RaRecord } from 'react-admin'

export interface LabelRecord {
  id: string
  name: string | null
  sortName: string | null
  version: string
  etag?: string
  profile?: LabelProfile
  externalReferences?: { source: string; externalId: string; isPrimary: boolean }[]
}
export interface ArtistProfile {
  biography: string | null; biographySourceUrl: string | null; favourite: boolean; notes: string | null
  reviewStatus: string; links: { kind: string; url: string; title: string | null; sourceUrl: string | null }[]
}
export interface ArtistProfileSnapshot { profile: ArtistProfile; etag: string }

export interface LabelProfile {
  description: string | null
  countryCode: string | null
  city: string | null
  foundedYear: number | null
  lifecycleStatus: string
  notes: string | null
  favourite: boolean
  reviewStatus: string
  links: { kind: string; url: string; title: string | null; sourceUrl: string | null }[]
}

function profileForSave(profile: LabelProfile): LabelProfile {
  return {
    description: profile.description || null, countryCode: profile.countryCode || null,
    city: profile.city || null, foundedYear: profile.foundedYear ?? null,
    lifecycleStatus: profile.lifecycleStatus, notes: profile.notes || null,
    favourite: profile.favourite, reviewStatus: profile.reviewStatus,
    links: profile.links.map(link => ({
      kind: link.kind, url: link.url, title: link.title || null, sourceUrl: link.sourceUrl || null,
    })),
  }
}

interface Problem {
  title?: string
  detail?: string
  code?: string
  traceId?: string
  errors?: Record<string, string[]>
}

export interface MergePreview {
  operationId: string
  expiresUtc: string
  survivor: LabelRecord
  retired: LabelRecord
  aliases: { value: string; isPrimary: boolean }[]
  externalReferences: { source: string; externalId: string; isPrimary: boolean }[]
  releaseLinks: { releaseId: string; isPrimary: boolean; role: string | null }[]
  blockers: string[]
  warnings: string[]
  etag: string
  profile?: LabelProfile
  artwork?: ArtworkEntry[]
  relationships?: { id: string; fromLabelId: string; toLabelId: string; type: string; source: string; sourceUrl: string | null; notes: string | null }[]
  memberships?: GroupMembership[]
}
export interface ImportDecision {
  kind: 'artist' | 'recording' | 'release'; providerId: number
  action: 'create' | 'reuse' | 'unresolved'; canonicalId: string | null; evidence: string
}
export interface ImportIdentity {
  kind: ImportDecision['kind']; providerId: number; name: string; action: string; canonicalId: string | null
  compoundReview: boolean; mixName: string | null; isrc: string | null
  evidence: string | null
  candidates: { id: string; name: string | null; mixName: string | null; isrc: string | null }[]
}
export const bulkImportReason = 'Reviewer deliberately bulk-accepted straightforward new source identities; exceptions require individual review.'
export function straightforwardImportDecisions(identities: ImportIdentity[], warnings: string[]): ImportDecision[] {
  return identities.filter(item => item.action === 'undecided' && item.kind !== 'release' &&
    !item.compoundReview && item.candidates.length === 0 &&
    !warnings.some(warning => warning.startsWith(`Track ${item.providerId}: another source listing shares`)))
    .map(item => ({ kind: item.kind, providerId: item.providerId, action: 'create', canonicalId: null, evidence: bulkImportReason }))
}
export interface ImportOutcome {
  operationId: string; releaseId: string; appliedUtc: string; noOp: boolean
  createdArtists: number; createdRecordings: number; createdPlacements: number; auditId: string
}
export interface CatalogRelease {
  id: string; title: string | null; catalogNumber: string | null; publishDate: string | null
  labelId: string | null; labelName: string | null; placementCount: number; coveredPlacementCount: number
  primaryArtists: ReleaseCredit[]; coverAssetId: string | null
}
export interface ReleaseCredit {
  artistId: string; artistName: string | null; creditedName: string | null; role: string
  position: number | null; identityStatus: string
}
export interface CatalogArtist {
  id: string; name: string | null; kind: string; identityStatus: string; roles: string[]
  recordingCount: number; coveredRecordingCount: number
}
export interface ArtistDetail extends Omit<CatalogArtist, 'roles' | 'recordingCount' | 'coveredRecordingCount'> {
  sortName: string | null; version: string; aliases: string[]
  externalReferences: { source: string; externalId: string; isPrimary: boolean; trackEvidence?: SavedTrackIdentityEvidence | null }[]
}
export interface ArtistAppearance {
  creditId: string; releaseId: string | null; releaseTitle: string | null
  recordingId: string | null; placementId: string | null; trackTitle: string | null; mixName: string | null
  role: string; scope: string; creditedName: string | null; position: number | null
}
export interface GroupedArtistAppearance {
  releaseId: string | null; releaseTitle: string | null; recordingId: string | null; placementId: string | null
  trackTitle: string | null; mixName: string | null; coverAssetId: string | null
  labels: { id: string; name: string | null; isPrimary: boolean }[]
  credits: { role: string; scope: string; creditedName: string | null }[]
  contributors: ReleaseCredit[]
  publishDate: string | null
  newReleaseDate: string | null
  genre?: string | null
  subgenre?: string | null
  bpm?: number | null
  bpmMax?: number | null
  keyName?: string | null
  musicalMetadata?: CatalogMusicalMetadata | null
}
export interface ReleaseDetail {
  id: string; title: string | null; version: string; catalogNumber: string | null; upc: string | null
  publishDate: string | null; newReleaseDate: string | null
  labels: { id: string; name: string | null; role: string | null; isPrimary: boolean }[]
  credits: ReleaseCredit[]; externalReferences: { source: string; externalId: string; isPrimary: boolean; externalLinks?: EnrichmentExternalLink[]; trackEvidence?: SavedTrackIdentityEvidence | null }[]
  musicalMetadata?: CatalogMusicalMetadata | null
}
export interface ReleaseTrack {
  placementId: string; recordingId: string; title: string | null; mixName: string | null; isrc: string | null
  durationMs: number | null; displayOrder: number; sourcePosition: number | null; orderSource: string
  discNumber: number | null; trackNumber: number | null; credits: ReleaseCredit[]; recordingCredits: ReleaseCredit[]
  externalReferences: { source: string; externalId: string; isPrimary: boolean }[]
}
export interface CatalogTrack {
  linkedCopyCount?: number
  placementId: string | null; recordingId: string; title: string | null; mixName: string | null; isrc: string | null
  durationMs: number | null; releaseId: string | null; releaseTitle: string | null; coverAssetId: string | null
  publishDate: string | null; newReleaseDate: string | null; displayOrder: number | null; sourcePosition: number | null
  orderSource: string | null; discNumber: number | null; trackNumber: number | null; releaseCount: number
  labels: { id: string; name: string | null; role: string | null; isPrimary: boolean }[]
  credits: ReleaseCredit[]; recordingCredits: ReleaseCredit[]
  externalReferences: { source: string; externalId: string; isPrimary: boolean }[]
  artistCredits: { role: string; scope: string; creditedName: string | null }[]
  genre?: string | null; subgenre?: string | null; bpm?: number | null; keyName?: string | null
  musicalMetadata?: CatalogMusicalMetadata | null
}
export interface SonoVaultTrackIdentityEvidence {
  beatportTrackId: string; sonoVaultTrackId: string; beatportIdConfirmed: boolean
  title: string | null; isrc: string | null
  artists: { name: string; role: string; reference: { source: string; externalId: string } | null }[]
  releases: { id: string; title: string; labelId: string | null; labelName: string | null }[]
  links: EnrichmentExternalLink[]; retrievedAt: string; warnings: string[]; evidenceId: string | null
}
export interface SavedTrackIdentityEvidence {
  candidateId: string; retrievedAt: string; track: SonoVaultTrackIdentityEvidence
  catalogReleaseId: string; placementId: string; placementVersion: string
  recordingId: string; recordingVersion: string; catalogTitle: string | null; catalogIsrc: string | null
}
export interface RecordingDetail {
  linkedCopyCount?: number
  id: string; title: string | null; mixName: string | null; isrc: string | null; durationMs: number | null; version: string
  credits: ReleaseCredit[]; externalReferences: { source: string; externalId: string; isPrimary: boolean; externalLinks?: EnrichmentExternalLink[] }[]; releaseCount: number
  musicalMetadata?: CatalogMusicalMetadata | null
}
export interface CatalogMusicalMetadata {
  bpm: number | null; keyValue: string | null; keyNotation: string | null
  genres: string[] | null; subgenres: string[] | null; preferredGenre: string | null
}
export interface EnrichmentApplyOutcome { reviewId: string; entityId: string; appliedAt: string; fields: string[] }
export interface EnrichmentReview {
  id: string; version: string; entityKind: string; entityId: string; createdAt: string; etag: string
  candidate: EnrichmentLookup['candidates'][number]; fields: { field: string; label: string; current: unknown; proposed: unknown }[]
  warnings: string[]; outcome: EnrichmentApplyOutcome | null
}
export interface ImportPreview {
  operationId: string; expiresUtc: string; sourceReleaseId: number; title: string | null
  releaseId: string; labelId: string; sourceDigest: string; noOp: boolean; identityCount: number; trackCount: number
  catalogNumber: string | null; upc: string | null; publishDate: string | null; newReleaseDate: string | null
  createdArtists: number; createdRecordings: number; blockers: string[]; warnings: string[]
  outcome: ImportOutcome | null; supersededBy: string | null; releaseCredits: SourceCredit[]; etag: string
}
export interface RelatedLabel { id: string; name: string | null; version: string }
export interface LabelRelationship {
  id: string; from: RelatedLabel; to: RelatedLabel; type: 'imprint_of' | 'distributed_by'
  source: string; sourceUrl: string | null; notes: string | null; createdUtc: string
}
export interface LabelRelationships { labelId: string; items: LabelRelationship[]; etag: string }
export interface RelationshipInput {
  id: string | null; toLabelId: string; type: 'imprint_of' | 'distributed_by'; source: string
  sourceUrl: string | null; notes: string | null; targetVersion: string
}
export interface LabelGroup {
  id: string; kind: 'family' | 'organisation'; name: string; sortName: string | null
  description: string | null; website: string | null; version: string; currentMembers: number; etag?: string
}
export interface MembershipFields {
  status: 'current' | 'former' | 'unknown'; since: string | null; until: string | null
  source: string; sourceUrl: string | null; notes: string | null
}
export interface GroupMembership extends MembershipFields {
  id: string; label: RelatedLabel; group: LabelGroup; version: string; etag?: string
}
export interface GroupPage<T> { items: T[]; total: number; page: number; pageSize: number; counts?: Record<string, number> }
export interface RelatedGroupLabel { label: RelatedLabel; reasons: { kind: 'family' | 'organisation' | 'parent'; id: string; name: string }[] }

export interface ArtworkEntry {
  id: string
  assetId: string
  role: string
  caption: string | null
  isPreferred: boolean
}
export interface ArtworkItem extends ArtworkEntry {
  mediaType: string
  byteLength: number
  width: number | null
  height: number | null
  originalFilename: string | null
  sourceUrl: string | null
  attribution: string | null
  usageRights: string
}
export interface ArtworkGallery { labelId?: string; releaseId?: string; artistId?: string; items: ArtworkItem[]; etag: string }
export interface ArtworkCandidate {
  provider: string; candidateId: string; revision: string; title: string; sourceUrl: string; attribution: string | null
}
export interface ArtworkCandidates { providers: string[]; items: ArtworkCandidate[] }
export interface BackupInfo { id: string; filename: string; createdUtc: string; bytes: number }
export type BackupKind = 'catalog' | 'scanner'
export interface BackupSource { kind: BackupKind; name: string; configured: boolean }
export interface BackupList { items: BackupInfo[]; retainNewest: number }
export interface BackupJob {
  id: string; status: string; stage: string; createdUtc: string
  backup?: BackupInfo; warnings?: string[]; error?: string; kind?: BackupKind
}
export interface PurchaseCandidate {
  releaseId: number; title: string; sourceKind: string; hasCachedRelease: boolean
  /** Catalog Releases already owning this Beatport release ID; empty when not admitted or status is unavailable. */
  admittedReleaseIds: string[]
  /** Import readiness; null when the source release could not be summarised. */
  readiness: PurchaseReadiness | null
}
export interface PurchaseReadiness {
  readiness: 'ready' | 'incomplete_source' | 'label_review'
  hydratedTrackCount: number; manifestTrackCount: number; labelCandidateCount: number; blockerCodes: string[]
}
export interface PurchaseBatchItem {
  releaseId: number; title: string; status: 'admitted' | 'would_admit' | 'needs_review' | 'failed'; reasons: string[]
  tracks: number; newArtists: number; unresolvedArtists: number; newRecordings: number; reusedRecordings: number; catalogReleaseId: string | null
}
export interface PurchaseBatchReport { dryRun: boolean; items: PurchaseBatchItem[] }
export const purchaseBatchSize = 25
export interface PurchaseCandidatePage extends GroupPage<PurchaseCandidate> { admissionStatusAvailable: boolean; hideAdmitted: boolean; readyOnly: boolean }
export interface SourceCredit { providerId: number; name: string; role: string; position: number }
export interface SourceTrack {
  sourcePosition: number; providerId: number | null; status: string; title: string | null
  mixName: string | null; isrc: string | null; durationMs: number | null; credits: SourceCredit[]; retrievedUtc: string | null
}
export interface PurchaseInspection {
  source: {
    releaseId: number; sourceKind: string; title: string | null; label: { providerId: number; name: string } | null
    catalogNumber: string | null; upc: string | null; publishDate: string | null; newReleaseDate: string | null
    retrievedUtc: string | null; bundleDigest: string; sourceComplete: boolean; declaredTrackCount: number | null
    manifestTrackCount: number; hydratedTrackCount: number; credits: SourceCredit[]; tracks: GroupPage<SourceTrack>
    diagnostics: { code: string; severity: string; message: string; sourcePosition: number | null }[]
  }
  labelCandidates: RelatedLabel[]; labelCandidateCount: number
}

export interface BeatportConnection {
  configured: boolean; reachable: boolean; signedIn: boolean; username: string | null; signedInUtc: string | null
  cachedResponses: number; cachedEntities: number; upstreamRequests: number; throttled: number
}
export interface BeatportBackfillResult {
  releaseId: number; sourceCompleteBefore: boolean; sourceCompleteAfter: boolean; releaseRefreshed: boolean
  tracksRequested: number; tracksFetched: number; tracksNotFound: number; remainingBlockers: string[]
}
export interface BeatportRef { id: number; name: string }
export interface EnrichmentExternalLink { source: string; externalId: string; url: string }
export interface EnrichmentMetadata {
  externalLinks?: EnrichmentExternalLink[]
  name: string | null; mixName: string | null; isrc: string | null; durationMs: number | null
  bpm: number | null; musicalKey: { value: string; notation: string } | null
  genre: string | null; labelName: string | null; catalogNumber: string | null; releaseDate: string | null
  genres?: string[] | null; subgenres?: string[] | null
  country?: string | null; formationYear?: number | null; formationDate?: string | null
  socialLinks?: Record<string, string> | null
  releaseDetails?: {
    reportedReleaseDate: string | null; selectedEditionId: string | null
    musicBrainzReleaseIds?: string[] | null; musicBrainzReleaseGroupIds?: string[] | null
    editions: { id: string; source: string; externalId: string; title: string | null; format: string | null
      releaseDate: string | null; datePrecision: string | null; catalogNumber: string | null
      barcode: string | null; labelName: string | null; labelId?: string | null; trackCount: number | null }[]
    tracks: { id: string; title: string; isrc: string | null; discNumber: number | null; trackNumber: number | null
      credits: { name: string; role: string }[] }[]
  } | null
  externalReferences: { source: string; externalId: string }[] | null
  credits: { name: string; role: string; reference: { source: string; externalId: string } | null }[] | null
}
export interface EnrichmentLookup {
  providerId: string; retrievedAt: string; sourceVersion?: string | null; nextCursor?: string | null
  query: { catalogId: string; catalogVersion: string; name: string | null; mixName: string | null
    isrc: string | null; durationMs: number | null; artistNames: string[]
    labelNames?: string[] | null; labelName?: string | null; catalogNumber?: string | null
    catalogPublishDate?: string | null; lookupCandidateId?: string | null; lookupEditionId?: string | null
    catalogMusicalMetadata?: CatalogMusicalMetadata | null; lookupByName?: boolean
    externalReferences?: { source: string; externalId: string }[] }
  candidates: { providerId: string; candidateId: string; editionId: string | null; revision: string | null
    match: { basis: string; explanation: string; conflicts: string[] }; metadata: EnrichmentMetadata
    reportedRelease?: { source: string; id: string; title: string | null } | null
    evidence: { field: string; source: string; sourceRecordId: string | null; sourceUrl: string | null; retrievedAt: string; attribution: string | null }[] }[]
  warnings: string[]
}
export interface SonoImportIdentity {
  id: string; name: string; ownerId: string | null
  candidates: { id: string; name: string | null; mixName: string | null; isrc: string | null }[]
}
export interface SonoImportPreview {
  id: string; version: string; etag: string; candidate: EnrichmentLookup['candidates'][number]
  labels: RelatedLabel[]; artists: SonoImportIdentity[]; recordings: SonoImportIdentity[]
  existingReleaseId: string | null; releaseCandidates: { id: string; name: string | null }[]
  blockers: string[]; warnings: string[]
}
export interface SonoImportIntent {
  labelId: string | null; artists: { providerId: string; canonicalId: string | null }[]
  recordings: { providerId: string; canonicalId: string | null }[]; allowIncomplete: boolean; confirmDistinctRelease: boolean
}
export interface SonoImportOutcome { reviewId: string; releaseId: string; recordings: number; placements: number }
export interface EnrichmentBatchSelection { reviewId: string; fields: string[]; preferredGenre: string | null }
export interface EnrichmentBatchOutcome {
  reviewId: string; releaseId: string; appliedAt: string; recordings: EnrichmentApplyOutcome[]
}
export interface EnrichmentBatchReview {
  id: string; version: string; etag: string; releaseId: string; createdAt: string
  candidate: EnrichmentLookup['candidates'][number]; warnings: string[]
  tracks: { candidateId: string; title: string; status: string; reasons: string[]; recordingIds: string[]
    review: Omit<EnrichmentReview, 'etag'> | null }[]
  outcome: EnrichmentBatchOutcome | null
}
export interface MediaFileTags {
  artists: string | null; remixers: string | null; barcode: string | null; catalogNumber: string | null
  trackNumber: string | null; discNumber: string | null; bpm: string | null; musicalKey: string | null; genre: string | null; year: string | null
}
export interface MediaInventoryItem {
  id: number; library: string; relativePath: string; title: string | null; mix: string | null; artist: string | null
  album: string | null; isrc: string | null; durationSeconds: number | null; contentHash: string | null
  sizeBytes: number; scannedUtc: string; lastModifiedUtc?: string; path: string; label?: string | null; release?: string | null; fingerprintKey?: string | null
  tags?: MediaFileTags | null; format?: string | null
}
export interface MediaGroup {
  key: string; name: string; label: string | null; release: string | null; fileCount: number
  libraries: string[]; canAssociateRelease: boolean
  associatedReleaseId?: string | null; associatedReleaseTitle?: string | null
}
export function mediaLibraryName(value: string, names: Record<string, string> = {}) {
  return names[value] ?? value
}
export interface MediaLibrarySetting { id: string; name: string; root: string; enabled: boolean }
export interface MediaLibrarySettings { libraries: MediaLibrarySetting[]; version: string; etag: string }
export interface MediaReleaseAssociation {
  reviewId: string; groupKey: string; releaseId: string; releaseTitle: string; label: string | null
  mediaReleaseTitle: string; fileCount: number; libraries: string[]; appliedAt: string
}
export interface MediaReleaseReview {
  id: string; version: string; etag: string; groupKey: string; label: string | null; releaseTitle: string
  releaseId: string; catalogTitle: string; files: MediaInventoryItem[]; evidence: string[]; createdAt: string
  outcome: MediaReleaseAssociation | null
}
export interface MediaRecordingCandidate {
  recordingId: string; title: string | null; mix: string | null; status: string; evidence: string[]; blockers: string[]
}
export interface MediaLinkOutcome { reviewId: string; mediaId: string; recordingId: string; appliedAt: string }
export interface MediaLinkReview {
  id: string; version: string; etag: string; media: MediaInventoryItem; candidate: MediaRecordingCandidate
  createdAt: string; verifiedSha256: string; sidecarTitle: string | null; sidecarMix: string | null; outcome: MediaLinkOutcome | null
}
export interface ManualMediaReview {
  id: string; version: string; etag: string; media: MediaInventoryItem; candidate: MediaRecordingCandidate
  previousRecordingId: string | null; verifiedSha256: string; createdAt: string; outcome: MediaLinkOutcome | null
}
export interface MediaTrackSelection { mediaId: number; recordingId: string }
export interface MediaMatchSelection { mediaId: number; recordingId: string | null; classification: string | null }
export interface MediaMatchRow extends MediaReconciliationFile { classification: string }
export interface MediaMatchPlan { version: string; etag: string; files: MediaMatchRow[] }
export interface PseudoMediaChoice {
  mediaId: number; recordingId: string | null; copyOfMediaId: number | null
  title: string | null; mix: string | null; artistId: string | null; newArtist: string | null
}
export interface PseudoReleaseRequest {
  operationId: string; planVersion: string; title: string; catalogNumber: string | null; items: PseudoMediaChoice[]
}
export interface PseudoReleaseOutcome { operationId: string; releaseId: string; recordings: number; mediaFiles: number }
export interface MediaMatchOutcome {
  reviewId: string; links: MediaLinkOutcome[]; classifications: MediaMatchSelection[]; appliedAt: string
}
export interface MediaMatchReview {
  id: string; version: string; etag: string; plan: Omit<MediaMatchPlan, 'etag'>; selections: MediaMatchSelection[]
  verifiedMediaIds: number[]; createdAt: string; outcome: MediaMatchOutcome | null
}
export interface MediaReconciliationFile {
  media: MediaInventoryItem; candidates: MediaRecordingCandidate[]; suggestedRecordingId: string | null
  linkedRecordingId: string | null; alreadyRegistered: boolean
}
export interface MediaReconciliationPlan {
  groupKey: string; releaseId: string; catalogTitle: string; version: string; etag: string; evidence: string[]
  tracks: { recordingId: string; title: string | null; mix: string | null; artists: string[] }[]
  files: MediaReconciliationFile[]; releaseAlreadyAssociated: boolean
}
export interface MediaReconciliationOutcome {
  reviewId: string; releaseId: string; links: MediaLinkOutcome[]; association: MediaReleaseAssociation; appliedAt: string
}
export interface MediaReconciliationReview {
  id: string; version: string; etag: string; plan: Omit<MediaReconciliationPlan, 'etag'>; selections: MediaTrackSelection[]
  verifiedMediaIds: number[]; createdAt: string; outcome: MediaReconciliationOutcome | null
}
export interface BeatportReleaseItem {
  id: number; name: string; type: string | null; artists: BeatportRef[]; remixers: BeatportRef[]; label: BeatportRef | null
  catalogLabelIds: string[]; catalogNumber: string | null; publishDate: string | null; trackCount: number | null; imageUrl: string | null
  beatportUrl: string; catalogReleaseIds: string[]; inPurchaseHistory: boolean | null; purchaseSourceComplete: boolean | null
}
export interface BeatportReleasePage { items: BeatportReleaseItem[]; total: number; page: number; pageSize: number }
export interface BeatportTrackItem {
  id: number; number: number | null; name: string; mixName: string | null; artists: BeatportRef[]; remixers: BeatportRef[]
  isrc: string | null; lengthMs: number | null; bpm: number | null; key: string | null; genre: string | null; beatportUrl: string
}
export interface BeatportReleaseDetail { release: BeatportReleaseItem; tracks: BeatportTrackItem[]; trackTotal: number }
export interface BeatportLabelItem { id: number; name: string; imageUrl: string | null; beatportUrl: string; catalogLabelIds: string[] }
export interface BeatportLabelPage { items: BeatportLabelItem[]; total: number; page: number; pageSize: number }
export type BeatportReleaseSort = 'newest' | 'oldest' | 'name'
export interface BeatportReleaseSearch {
  q?: string; labelId?: number; artistId?: number; sort?: BeatportReleaseSort; page?: number; pageSize?: number
  catalogNumber?: string; dateFrom?: string; dateTo?: string; trackName?: string
}

export function beatportIdentities(references: readonly { source: string; externalId: string; isPrimary: boolean }[] = []) {
  return references.filter(ref => ref.source === 'beatport' && /^[1-9][0-9]*$/.test(ref.externalId) && Number.isSafeInteger(Number(ref.externalId)))
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
    .map(ref => ({ id: Number(ref.externalId), isPrimary: ref.isPrimary }))
    .filter((ref, index, refs) => refs.findIndex(candidate => candidate.id === ref.id) === index)
}

export interface BeatportBackfillJob {
  id: string; status: 'queued' | 'running' | 'completed' | 'cancelled' | 'failed'; createdUtc: string
  totalReleases: number; processedReleases: number; completedReleases: number; tracksFetched: number; tracksNotFound: number
  currentReleaseId: number | null; finishedUtc?: string | null; error?: string | null; stillIncomplete?: number[] | null
}

export interface CatalogSessionStatus {
  available: boolean
  authenticated: boolean
  proxyUser?: string
  proxyLogoutPath?: string
}

export function createCatalogClient(fetcher: typeof fetch = fetch) {
  let token: string | undefined
  let nativeSession = false
  let proxyLogoutPath: string | undefined
  let lastAuthFailure: 'session' | 'apiKey' | undefined

  async function sessionStatus(): Promise<CatalogSessionStatus> {
    const response = await fetcher('/api/v1/session', { cache: 'no-store', credentials: 'same-origin' })
    if (response.status === 404) return { available: false, authenticated: false }
    if (!response.ok) {
      let problem: Problem = {}
      try { problem = await response.json() as Problem } catch { /* The response may not contain JSON. */ }
      throw new HttpError(problem.detail ?? problem.title ?? `Session check failed (${response.status}).`, response.status, problem)
    }
    const status: unknown = await response.json()
    if (!status || typeof status !== 'object' ||
      typeof (status as CatalogSessionStatus).available !== 'boolean' ||
      typeof (status as CatalogSessionStatus).authenticated !== 'boolean')
      throw new Error('The catalog returned an invalid session status.')
    const result = status as CatalogSessionStatus
    if ((result.proxyUser !== undefined || result.proxyLogoutPath !== undefined) &&
      (!result.authenticated || typeof result.proxyUser !== 'string' || !result.proxyUser.trim() ||
       typeof result.proxyLogoutPath !== 'string' || !/^\/(?!\/)[a-zA-Z0-9._~/-]+$/.test(result.proxyLogoutPath) ||
       result.proxyLogoutPath.split('/').some(segment => segment === '.' || segment === '..')))
      throw new Error('The catalog returned an invalid proxy session status.')
    return result
  }

  async function sessionRequest(method: 'POST' | 'DELETE', body?: { username: string; password: string }) {
    const headers: Record<string, string> = body ? { 'Content-Type': 'application/json' } : {}
    // Older APIs can require the bearer key before returning 404 for an unknown route.
    if (method === 'DELETE' && token) headers.Authorization = `Bearer ${token}`
    const response = await fetcher('/api/v1/session', {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'error',
    })
    if (response.status === 204 || (method === 'DELETE' && response.status === 404)) return
    let problem: Problem = {}
    try { problem = await response.json() as Problem } catch { /* The response may not contain JSON. */ }
    const message = response.status === 401 && method === 'POST'
      ? 'Username or password was not accepted.'
      : problem?.detail ?? problem?.title ?? `Session request failed (${response.status}).`
    throw new HttpError(message, response.status, problem)
  }

  async function request(path: string, init: RequestInit = {}, resource = 'labels') {
    if (!token && !nativeSession) throw new HttpError('Sign in to the local catalog.', 401)
    const headers = new Headers(init.headers)
    if (token) headers.set('Authorization', `Bearer ${token}`)
    const response = await fetcher(`/api/v1/${resource}${path}`, {
      ...init, headers, cache: 'no-store', credentials: 'same-origin',
    })
    if (!response.ok) {
      const problem: Problem = await response.json()
      if (response.status === 401) lastAuthFailure = token ? 'apiKey' : 'session'
      const message = response.status === 404 && (resource === 'backup-sources' || resource === 'backups' && (path === '' || path.startsWith('?')))
        ? 'The running catalog API does not provide backup support. Restart the API with the updated backend, then refresh backups.'
        : response.status === 412 && problem.code !== 'merge_state_changed' && problem.code !== 'relationship_state_changed' && problem.code !== 'group_state_changed' && problem.code !== 'enrichment_state_changed'
        ? resource === 'media-libraries'
          ? 'Library settings changed; your edits were not saved. Reload saved settings before saving again.'
          : resource === 'artists'
          ? 'This Artist changed since you opened it. Your edit was not saved. Reload the profile or artwork before editing again.'
          : resource === 'releases'
          ? 'This release changed since you opened it. Your edit was not saved. Reload the artwork before editing again.'
          : 'This label changed since you opened it. Your edit was not saved. Reload the label before editing again.'
        : problem.detail ?? problem.title ?? `Catalog request failed (${response.status}).`
      throw new HttpError(message, response.status, {
        ...problem,
        errors: problem.errors
          ? Object.fromEntries(Object.entries(problem.errors).map(([field, messages]) => [field, messages.join(' ')]))
          : undefined,
      })
    }
    return response
  }

  function labelResource(resource: string) {
    if (resource !== 'labels') throw new Error(`Unsupported catalog resource: ${resource}`)
  }

  async function read<RecordType extends RaRecord>(id: string | number, signal?: AbortSignal) {
    const response = await request(`/${encodeURIComponent(id)}`, { signal })
    const label: RecordType = await response.json()
    const etag = response.headers.get('ETag')
    if (!etag) throw new Error('Catalog response is missing an ETag; editing is unavailable.')
    return { ...label, etag }
  }

  const unsupported = async () => { throw new Error('This catalog operation is not available yet.') }

  const dataProvider: DataProvider = {
    getList: async (resource, params) => {
      labelResource(resource)
      const query = new URLSearchParams({
        page: String(params.pagination?.page ?? 1),
        pageSize: String(params.pagination?.perPage ?? 25),
        sort: params.sort?.field ?? 'name',
        order: (params.sort?.order ?? 'ASC').toLowerCase(),
      })
      for (const field of ['q', 'normalizedName', 'source', 'externalId', 'media', 'sonovault']) {
        const value: unknown = params.filter?.[field]
        if (typeof value === 'string' && value.trim()) query.set(field, value)
      }
      const response = await request(`?${query}`, { signal: params.signal })
      const page = await response.json()
      return { data: page.items, total: page.total }
    },
    getOne: async <RecordType extends RaRecord>(resource: string, params: GetOneParams<RecordType> & { signal?: AbortSignal }) => {
      labelResource(resource)
      return { data: await read<RecordType>(params.id, params.signal) }
    },
    getMany: async <RecordType extends RaRecord>(resource: string, params: GetManyParams<RecordType> & { signal?: AbortSignal }) => {
      labelResource(resource)
      return { data: await Promise.all(params.ids.map(id => read<RecordType>(id, params.signal))) }
    },
    create: async (resource, params) => {
      labelResource(resource)
      const response = await request('', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: params.data.name, sortName: params.data.sortName || null }),
      })
      return { data: { ...await response.json(), etag: response.headers.get('ETag') } }
    },
    update: async (resource, params) => {
      labelResource(resource)
      // Use the form's original read token, never a freshly fetched token or shared last-seen cache.
      const etag: unknown = params.previousData?.etag
      if (typeof etag !== 'string' || !etag)
        throw new HttpError('Reload this label to obtain its edit version.', 428)
      const patch: Record<string, unknown> = {}
      for (const field of ['name', 'sortName'] as const) {
        if (params.data[field] !== params.previousData?.[field])
          patch[field] = field === 'sortName' ? params.data[field] || null : params.data[field]
      }
      if (params.data.profile && JSON.stringify(profileForSave(params.data.profile)) !==
        JSON.stringify(params.previousData?.profile ? profileForSave(params.previousData.profile) : undefined))
        patch.profile = profileForSave(params.data.profile)
      if (!Object.keys(patch).length) return { data: params.previousData }
      const response = await request(`/${encodeURIComponent(params.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/merge-patch+json', 'If-Match': etag },
        body: JSON.stringify(patch),
      })
      return { data: { ...await response.json(), etag: response.headers.get('ETag') } }
    },
    getManyReference: unsupported,
    updateMany: unsupported,
    delete: unsupported,
    deleteMany: unsupported,
    supportAbortSignal: true,
  }

  const authProvider: AuthProvider = {
    login: async ({ apiKey, username, password }: { apiKey?: string; username?: string; password?: string }) => {
      lastAuthFailure = undefined
      if (apiKey) {
        nativeSession = false
        token = apiKey
        try {
          await request('?pageSize=1')
        } catch (error) {
          token = undefined
          lastAuthFailure = undefined
          throw error
        }
        return
      }
      if (!username || !password) throw new Error('Enter a username and password or an API key.')
      token = undefined
      nativeSession = false
      await sessionRequest('POST', { username, password })
      nativeSession = true
    },
    logout: async () => {
      const gatewayLogout = proxyLogoutPath
      if (token || nativeSession) {
        // The cookie is shared across tabs, even if this tab only used an API key.
        try {
          await sessionRequest('DELETE')
        } catch (error) {
          const reason = error instanceof HttpError ? ` ${error.message}` : ''
          throw new Error(`Could not confirm sign-out. Check your connection and try again.${reason}`, { cause: error })
        }
      }
      token = undefined
      nativeSession = false
      proxyLogoutPath = undefined
      lastAuthFailure = undefined
      if (gatewayLogout) return `${window.location.origin}${gatewayLogout}`
    },
    checkAuth: async () => {
      if (token) return
      const status = await sessionStatus()
      if (status.authenticated) {
        nativeSession = true
        proxyLogoutPath = status.proxyLogoutPath
        return
      }
      nativeSession = false
      proxyLogoutPath = undefined
      throw new Error('Sign in to the local catalog.')
    },
    checkError: async (error: { status?: number }) => {
      if (error.status === 401) {
        const failure = lastAuthFailure ?? (nativeSession ? 'session' : token ? 'apiKey' : undefined)
        token = undefined
        nativeSession = false
        proxyLogoutPath = undefined
        lastAuthFailure = undefined
        throw new Error(failure === 'session'
          ? 'Your session has expired. Sign in again.'
          : failure === 'apiKey'
            ? 'Your API key is no longer accepted. Sign in again.'
            : 'Your session or API key is no longer valid. Sign in again.')
      }
    },
    getPermissions: async () => [],
  }

  const mergeClient = {
    preview: async (survivorId: string, retiredLabelId: string): Promise<MergePreview> => {
      const response = await request(`/${encodeURIComponent(survivorId)}/merge-previews`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ retiredLabelId }),
      })
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Merge review is missing its ETag; apply is unavailable.')
      return { ...await response.json(), etag }
    },
    apply: async (preview: MergePreview, reason: string, operator: string) => {
      const response = await request(`/${encodeURIComponent(preview.operationId)}/apply`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'If-Match': preview.etag },
        body: JSON.stringify({ reason, operator: operator || null }),
      }, 'label-merge-previews')
      return await response.json() as { canonicalId: string; operationId: string; auditId: string }
    },
  }
  async function gallery(response: Response): Promise<ArtworkGallery> {
    const etag = response.headers.get('ETag')
    if (!etag) throw new Error('Artwork response is missing its ETag; editing is unavailable.')
    return { ...await response.json(), etag }
  }
  function artworkFor(resource: 'labels' | 'releases' | 'artists') { return {
    get: async (id: string, signal?: AbortSignal) =>
      gallery(await request(`/${encodeURIComponent(id)}/artwork`, { signal }, resource)),
    upload: async (id: string, etag: string, form: FormData) =>
      gallery(await request(`/${encodeURIComponent(id)}/artwork`, {
        method: 'POST', headers: { 'If-Match': etag }, body: form,
      }, resource)),
    save: async (id: string, etag: string, items: ArtworkEntry[]) =>
      gallery(await request(`/${encodeURIComponent(id)}/artwork`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', 'If-Match': etag },
        body: JSON.stringify({ items: items.map(({ id, assetId, role, caption, isPreferred }) =>
          ({ id, assetId, role, caption: caption || null, isPreferred })) }),
      }, resource)),
    image: async (assetId: string, original = false, signal?: AbortSignal) =>
      (await request(`/${encodeURIComponent(assetId)}/${original ? 'original' : 'thumbnail'}`, { signal }, 'artwork-assets')).blob(),
    candidates: async (id: string, signal?: AbortSignal): Promise<ArtworkCandidates> =>
      (await request(`/${encodeURIComponent(id)}/artwork-candidates`, { signal }, resource)).json(),
    preview: async (id: string, candidate: ArtworkCandidate, signal?: AbortSignal): Promise<Blob> =>
      (await request(`/${encodeURIComponent(id)}/artwork-candidates/preview?${new URLSearchParams({
        provider: candidate.provider, candidateId: candidate.candidateId, revision: candidate.revision,
      })}`, { signal }, resource)).blob(),
    attach: async (id: string, etag: string, candidate: ArtworkCandidate, isPreferred = true, signal?: AbortSignal) =>
      gallery(await request(`/${encodeURIComponent(id)}/artwork-candidates/attach`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'If-Match': etag },
        body: JSON.stringify({ provider: candidate.provider, candidateId: candidate.candidateId, revision: candidate.revision, isPreferred }), signal,
      }, resource)),
  } }
  const artworkClient = artworkFor('labels')
  const artistArtworkClient = artworkFor('artists')
  const releaseArtworkClient = artworkFor('releases')
  async function relationships(response: Response): Promise<LabelRelationships> {
    const etag = response.headers.get('ETag')
    if (!etag) throw new Error('Relationships response is missing its ETag; editing is unavailable.')
    return { ...await response.json(), etag }
  }
  const relationshipsClient = {
    get: async (id: string, signal?: AbortSignal) =>
      relationships(await request(`/${encodeURIComponent(id)}/relationships`, { signal })),
    save: async (id: string, etag: string, items: RelationshipInput[]) =>
      relationships(await request(`/${encodeURIComponent(id)}/relationships`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', 'If-Match': etag }, body: JSON.stringify({ items }),
      })),
    edge: async (id: string, etag: string, item: {
      id: string | null; relatedLabelId: string; type: 'imprint_of' | 'distributed_by'; incoming: boolean
      source: string; sourceUrl: string | null; notes: string | null; targetVersion: string; remove: boolean
    }) => relationships(await request(`/${encodeURIComponent(id)}/relationship-edges`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', 'If-Match': etag }, body: JSON.stringify(item),
    })),
  }
  async function tagged<T>(response: Response): Promise<T & { etag: string }> {
    const etag = response.headers.get('ETag')
    if (!etag) throw new Error('Catalog response is missing its edit token. Reload before editing.')
    return { ...await response.json(), etag }
  }
  const groupClient = {
    list: async (query: URLSearchParams, signal?: AbortSignal): Promise<GroupPage<LabelGroup>> =>
      (await request(`?${query}`, { signal }, 'label-groups')).json(),
    get: async (id: string, signal?: AbortSignal) =>
      tagged<LabelGroup>(await request(`/${encodeURIComponent(id)}`, { signal }, 'label-groups')),
    label: async (id: string, signal?: AbortSignal) => read<LabelRecord>(id, signal),
    create: async (fields: Pick<LabelGroup, 'kind' | 'name' | 'sortName' | 'description' | 'website'>) =>
      tagged<LabelGroup>(await request('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields) }, 'label-groups')),
    update: async (id: string, etag: string, fields: Pick<LabelGroup, 'name' | 'sortName' | 'description' | 'website'>) =>
      tagged<LabelGroup>(await request(`/${encodeURIComponent(id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/merge-patch+json', 'If-Match': etag }, body: JSON.stringify(fields),
      }, 'label-groups')),
    members: async (labelId: string | undefined, groupId: string | undefined, page: number, status: string, signal?: AbortSignal): Promise<GroupPage<GroupMembership>> =>
      (await request(`/${encodeURIComponent(labelId ?? groupId ?? '')}/${labelId ? 'group-memberships' : 'members'}?page=${page}&pageSize=10&status=${status}`,
        { signal }, labelId ? 'labels' : 'label-groups')).json(),
    membership: async (id: string, signal?: AbortSignal) =>
      tagged<GroupMembership>(await request(`/${encodeURIComponent(id)}`, { signal }, 'label-group-memberships')),
    saveMembership: async (id: string | undefined, etag: string | undefined, fields: MembershipFields & {
      labelVersion: string; groupVersion: string; labelId?: string; groupId?: string; confirmRejoin: boolean
    }) => tagged<GroupMembership>(await request(id ? `/${encodeURIComponent(id)}` : '', {
      method: id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(etag ? { 'If-Match': etag } : {}) },
      body: JSON.stringify(fields),
    }, 'label-group-memberships')),
    removeMembership: async (id: string, etag: string) => {
      await request(`/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'If-Match': etag } }, 'label-group-memberships')
    },
    related: async (id: string, page: number, kind: string, signal?: AbortSignal): Promise<GroupPage<RelatedGroupLabel>> =>
      (await request(`/${encodeURIComponent(id)}/related-labels?page=${page}&pageSize=10${kind ? `&kind=${kind}` : ''}`, { signal })).json(),
  }
  const backupsClient = {
    sources: async (signal?: AbortSignal): Promise<BackupSource[]> => (await request('', { signal }, 'backup-sources')).json(),
    list: async (signal?: AbortSignal, kind: BackupKind = 'catalog'): Promise<BackupList> =>
      (await request(kind === 'catalog' ? '' : '?kind=scanner', { signal }, 'backups')).json(),
    start: async (kind: BackupKind = 'catalog'): Promise<BackupJob> =>
      (await request(kind === 'catalog' ? '' : '?kind=scanner', { method: 'POST' }, 'backup-jobs')).json(),
    job: async (id: string, signal?: AbortSignal): Promise<BackupJob> =>
      (await request(`/${encodeURIComponent(id)}`, { signal }, 'backup-jobs')).json(),
    download: async (id: string, signal?: AbortSignal, kind: BackupKind = 'catalog') =>
      request(`/${encodeURIComponent(id)}/download${kind === 'scanner' ? '?kind=scanner' : ''}`, { signal }, 'backups'),
  }
  const json = { 'Content-Type': 'application/json' }
  const beatportClient = {
    prepareImport: async (releaseId: number, signal?: AbortSignal): Promise<BeatportBackfillResult> =>
      (await request(`/releases/${releaseId}/prepare-import`, { method: 'POST', signal }, 'beatport')).json(),
    connection: async (signal?: AbortSignal): Promise<BeatportConnection> => (await request('/connection', { signal }, 'beatport')).json(),
    signIn: async (username: string, password: string): Promise<BeatportConnection> =>
      (await request('/sign-in', { method: 'POST', headers: json, body: JSON.stringify({ username, password }) }, 'beatport')).json(),
    signOut: async () => { await request('/sign-out', { method: 'POST' }, 'beatport') },
    backfillRelease: async (releaseId: number, signal?: AbortSignal): Promise<BeatportBackfillResult> =>
      (await request(`/${releaseId}/beatport-backfill`, { method: 'POST', signal }, 'purchase-release-candidates')).json(),
    startJob: async (): Promise<BeatportBackfillJob> => (await request('', { method: 'POST' }, 'beatport-backfill-jobs')).json(),
    job: async (id: string, signal?: AbortSignal): Promise<BeatportBackfillJob> =>
      (await request(`/${encodeURIComponent(id)}`, { signal }, 'beatport-backfill-jobs')).json(),
    cancelJob: async (id: string): Promise<BeatportBackfillJob> =>
      (await request(`/${encodeURIComponent(id)}/cancel`, { method: 'POST' }, 'beatport-backfill-jobs')).json(),
    releases: async (search: BeatportReleaseSearch, signal?: AbortSignal): Promise<BeatportReleasePage> => {
      const query = new URLSearchParams()
      for (const [key, value] of Object.entries(search)) if (value !== undefined && value !== '') query.set(key, String(value))
      return (await request(`/releases?${query}`, { signal }, 'beatport')).json()
    },
    release: async (id: number, signal?: AbortSignal): Promise<BeatportReleaseDetail> =>
      (await request(`/releases/${id}`, { signal }, 'beatport')).json(),
    trackRelease: async (id: string, signal?: AbortSignal): Promise<BeatportReleaseDetail> =>
      (await request(`/tracks/${encodeURIComponent(id)}/release`, { signal }, 'beatport')).json(),
    labels: async (q: string, page: number, signal?: AbortSignal): Promise<BeatportLabelPage> =>
      (await request(`/labels?${new URLSearchParams({ q, page: String(page), pageSize: '25' })}`, { signal }, 'beatport')).json(),
    label: async (id: number, signal?: AbortSignal): Promise<BeatportLabelItem> =>
      (await request(`/labels/${id}`, { signal }, 'beatport')).json(),
  }
  const purchaseReleaseClient = {
    list: async (page: number, search: string, signal?: AbortSignal, hideAdmitted = false, readyOnly = false): Promise<PurchaseCandidatePage> =>
      (await request(`?${new URLSearchParams({ page: String(page), pageSize: '25', q: search,
        ...(hideAdmitted ? { hideAdmitted: 'true' } : {}), ...(readyOnly ? { readyOnly: 'true' } : {}) })}`,
        { signal }, 'purchase-release-candidates')).json(),
    inspect: async (id: number, page: number, signal?: AbortSignal): Promise<PurchaseInspection> =>
      (await request(`/${id}?page=${page}&pageSize=25`, { signal }, 'purchase-release-candidates')).json(),
    readyIds: async (signal?: AbortSignal): Promise<number[]> =>
      (await (await request('/ready', { signal }, 'purchase-release-admissions')).json() as { releaseIds: number[] }).releaseIds,
    admit: async (releaseIds: number[], dryRun: boolean, signal?: AbortSignal): Promise<PurchaseBatchReport> =>
      (await request('', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ releaseIds, dryRun, confirmed: !dryRun }) }, 'purchase-release-admissions')).json(),
  }
  const releaseImportClient = {
    preview: async (releaseId: number, basePreviewId?: string, decision?: ImportDecision, signal?: AbortSignal) =>
      tagged<ImportPreview>(await request('', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ releaseId, basePreviewId, decision }) }, 'release-import-previews')),
    get: async (id: string, signal?: AbortSignal) =>
      tagged<ImportPreview>(await request(`/${encodeURIComponent(id)}`, { signal }, 'release-import-previews')),
    identities: async (id: string, page: number, signal?: AbortSignal): Promise<GroupPage<ImportIdentity>> =>
      (await request(`/${encodeURIComponent(id)}/identities?page=${page}&pageSize=10`, { signal }, 'release-import-previews')).json(),
    tracks: async (id: string, page: number, signal?: AbortSignal): Promise<GroupPage<SourceTrack>> =>
      (await request(`/${encodeURIComponent(id)}/tracks?page=${page}&pageSize=10`, { signal }, 'release-import-previews')).json(),
    apply: async (preview: ImportPreview, reason: string, confirmed: boolean): Promise<ImportOutcome> =>
      (await request(`/${encodeURIComponent(preview.operationId)}/apply`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'If-Match': preview.etag },
        body: JSON.stringify({ reason, confirmed }) }, 'release-import-previews')).json(),
  }
  const releaseClient = {
    list: async (query: URLSearchParams, signal?: AbortSignal): Promise<GroupPage<CatalogRelease>> =>
      (await request(`?${query}`, { signal }, 'releases')).json(),
    get: async (id: string, signal?: AbortSignal): Promise<ReleaseDetail> =>
      (await request(`/${encodeURIComponent(id)}`, { signal }, 'releases')).json(),
    tracks: async (id: string, page: number, signal?: AbortSignal): Promise<GroupPage<ReleaseTrack>> =>
      (await request(`/${encodeURIComponent(id)}/tracks?page=${page}&pageSize=25`, { signal }, 'releases')).json(),
  }
  function versionEtag(version: string): string {
    const bytes = new TextEncoder().encode(version)
    return `"${btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))}"`
  }
  const enrichmentClient = {
    removeLabel: async (id: string, candidateId: string, etag: string, signal?: AbortSignal): Promise<void> => {
      await request(`/${encodeURIComponent(id)}/enrichment/sonovault/identities/${encodeURIComponent(candidateId)}`, {
        method: 'DELETE', headers: { 'If-Match': etag }, signal,
      }, 'labels')
    },
    acceptLabel: async (id: string, candidateId: string, version: string, signal?: AbortSignal): Promise<{ alreadyAccepted: boolean }> => {
      return (await request(`/${encodeURIComponent(id)}/enrichment/sonovault/accept`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'If-Match': versionEtag(version) },
        body: JSON.stringify({ candidateId, confirmed: true }), signal,
      }, 'labels')).json()
    },
    acceptNamedIdentity: async (resource: 'artists' | 'releases', id: string, candidateId: string, version: string,
      signal?: AbortSignal, evidence?: { evidenceId: string; releaseId: string; placementId: string }): Promise<{ changed: boolean; version: string }> =>
      (await request(`/${encodeURIComponent(id)}/enrichment/sonovault/accept`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'If-Match': versionEtag(version) },
        body: JSON.stringify({ candidateId, confirmed: true, ...evidence }), signal,
      }, resource)).json(),
    removeNamedIdentity: async (resource: 'artists' | 'releases', id: string, candidateId: string, version: string,
      signal?: AbortSignal): Promise<void> => {
      await request(`/${encodeURIComponent(id)}/enrichment/sonovault/identities/${encodeURIComponent(candidateId)}`, {
        method: 'DELETE', headers: { 'If-Match': versionEtag(version) }, signal,
      }, resource)
    },
    trackIdentityEvidence: async (beatportId: string, signal?: AbortSignal): Promise<SonoVaultTrackIdentityEvidence> =>
      (await request(`/sonovault/tracks/beatport/${encodeURIComponent(beatportId)}`,
        { method: 'POST', signal }, 'enrichment')).json(),
    prepareBatch: async (id: string, candidateId: string, catalogVersion: string, signal?: AbortSignal,
      provider: 'sonovault' | 'beatport' = 'beatport', editionId: string | null = null): Promise<EnrichmentBatchReview> => {
      const response = await request(`/${encodeURIComponent(id)}/enrichment/${provider}/track-reviews`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ candidateId, catalogVersion, editionId }), signal,
      }, 'releases')
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Track batch review is missing its ETag; applying is unavailable.')
      return { ...await response.json(), etag }
    },
    applyBatch: async (review: EnrichmentBatchReview, selections: EnrichmentBatchSelection[], reason: string,
      confirmed: boolean, signal?: AbortSignal): Promise<EnrichmentBatchOutcome> =>
      (await request(`/${encodeURIComponent(review.id)}/apply`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'If-Match': review.etag },
        body: JSON.stringify({ selections, reason, confirmed }), signal,
      }, 'enrichment-track-reviews')).json(),
    prepare: async (resource: 'recordings' | 'releases', id: string, candidateId: string, editionId: string | null,
      catalogVersion: string, signal?: AbortSignal, provider: 'sonovault' | 'beatport' = 'sonovault'): Promise<EnrichmentReview> => {
      const response = await request(`/${encodeURIComponent(id)}/enrichment/${provider}/reviews`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidateId, editionId, catalogVersion }), signal,
      }, resource)
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Enrichment review is missing its ETag; applying is unavailable.')
      return { ...await response.json(), etag }
    },
    apply: async (review: EnrichmentReview, fields: string[], preferredGenre: string | null, reason: string,
      confirmed: boolean, signal?: AbortSignal): Promise<EnrichmentApplyOutcome> =>
      (await request(`/${encodeURIComponent(review.id)}/apply`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'If-Match': review.etag },
        body: JSON.stringify({ fields, preferredGenre, reason, confirmed }), signal,
      }, 'enrichment-reviews')).json(),
    lookup: async (resource: 'recordings' | 'artists' | 'labels' | 'releases', id: string, signal?: AbortSignal, provider: 'sonovault' | 'beatport' = 'sonovault'): Promise<EnrichmentLookup> =>
      (await request(`/${encodeURIComponent(id)}/enrichment/${provider}`, { method: 'POST', signal }, resource)).json(),
    labelLookupByName: async (id: string, signal?: AbortSignal): Promise<EnrichmentLookup> =>
      (await request(`/${encodeURIComponent(id)}/enrichment/sonovault?byName=true`,
        { method: 'POST', signal }, 'labels')).json(),
    namedLookupByName: async (resource: 'artists' | 'releases', id: string, signal?: AbortSignal): Promise<EnrichmentLookup> =>
      (await request(`/${encodeURIComponent(id)}/enrichment/sonovault?byName=true`,
        { method: 'POST', signal }, resource)).json(),
    labelLookupPage: async (id: string, cursor: string, signal?: AbortSignal, byName = false): Promise<EnrichmentLookup> =>
      (await request(`/${encodeURIComponent(id)}/enrichment/sonovault?${new URLSearchParams({ cursor, ...(byName ? { byName: 'true' } : {}) })}`,
        { method: 'POST', signal }, 'labels')).json(),
    releaseCandidate: async (id: string, candidateId: string, editionId?: string, signal?: AbortSignal, provider: 'sonovault' | 'beatport' = 'sonovault'): Promise<EnrichmentLookup> => {
      const query = editionId === undefined ? '' : `?${new URLSearchParams({ editionId })}`
      return (await request(`/${encodeURIComponent(id)}/enrichment/${provider}/candidates/${encodeURIComponent(candidateId)}${query}`,
        { method: 'POST', signal }, 'releases')).json()
    },
  }
  const trackClient = {
    list: async (query: URLSearchParams, signal?: AbortSignal): Promise<GroupPage<CatalogTrack>> =>
      (await request(`?${query}`, { signal }, 'tracks')).json(),
    enrichment: async (id: string, signal?: AbortSignal): Promise<EnrichmentLookup> =>
      enrichmentClient.lookup('recordings', id, signal),
    recording: async (id: string, signal?: AbortSignal): Promise<RecordingDetail> =>
      (await request(`/${encodeURIComponent(id)}`, { signal }, 'recordings')).json(),
  }
  const artistClient = {
    appearances: async (id: string, tracks: boolean, page: number, signal?: AbortSignal): Promise<GroupPage<GroupedArtistAppearance>> =>
      (await request(`/${encodeURIComponent(id)}/${tracks ? 'track' : 'release'}-appearances?page=${page}&pageSize=25`, { signal }, 'artists')).json(),
    profile: async (id: string, signal?: AbortSignal): Promise<ArtistProfileSnapshot> => {
      const response = await request(`/${encodeURIComponent(id)}/profile`, { signal }, 'artists')
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Artist profile is missing its ETag; editing is unavailable.')
      return { profile: await response.json(), etag }
    },
    saveProfile: async (id: string, etag: string, profile: ArtistProfile): Promise<ArtistProfileSnapshot> => {
      const response = await request(`/${encodeURIComponent(id)}/profile`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', 'If-Match': etag }, body: JSON.stringify(profile),
      }, 'artists')
      const savedVersion = response.headers.get('ETag')
      if (!savedVersion) throw new Error('Artist profile save is missing its ETag. Reload to verify the saved state.')
      return { profile: await response.json(), etag: savedVersion }
    },
    list: async (query: URLSearchParams, signal?: AbortSignal): Promise<GroupPage<CatalogArtist>> =>
      (await request(`?${query}`, { signal }, 'artists')).json(),
    get: async (id: string, signal?: AbortSignal): Promise<ArtistDetail> =>
      (await request(`/${encodeURIComponent(id)}`, { signal }, 'artists')).json(),
    credits: async (id: string, tracks: boolean, page: number, signal?: AbortSignal): Promise<GroupPage<ArtistAppearance>> =>
      (await request(`/${encodeURIComponent(id)}/${tracks ? 'tracks' : 'releases'}?page=${page}&pageSize=25`, { signal }, 'artists')).json(),
  }
  const remoteInventoryClient = {
    createPseudoRelease: async (body: RemotePseudoRequest, signal?: AbortSignal): Promise<PseudoReleaseOutcome> =>
      (await request('/pseudo-releases', { method: 'POST', headers: json, body: JSON.stringify(body), signal }, 'remote-inventory')).json(),
    providerLookup: async (key: RemoteInventoryKey, version: string, provider: 'beatport' | 'sonovault',
      searchByMetadata: boolean, signal?: AbortSignal): Promise<EnrichmentLookup> =>
      (await request(`/provider-lookup/${provider}`, { method: 'POST', headers: json,
        body: JSON.stringify({ key, version, searchByMetadata }), signal }, 'remote-inventory')).json(),
    list: async (page: number, search: string, signal?: AbortSignal, options?: { device?: string; match?: string; sort?: string; order?: string; pageSize?: number }): Promise<RemoteInventoryPage> => {
      const query = new URLSearchParams({ page: String(page), q: search })
      for (const [field, value] of Object.entries(options ?? {})) if (value) query.set(field, String(value))
      return (await request(`?${query}`, { signal }, 'remote-inventory')).json()
    },
    proposals: async (items: RemoteInventoryKey[], signal?: AbortSignal): Promise<RemoteMatchProposal[]> =>
      (await request('/match-proposals', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }), signal }, 'remote-inventory')).json(),
    match: async (items: RemoteMatchSelection[], signal?: AbortSignal): Promise<{ saved: number; alreadyLinked: number }> =>
      (await request('/matches', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }), signal }, 'remote-inventory')).json(),
  }
  const mediaClient = {
    prepareSonoImport: async (releaseId: string, editionId: string | null, sourceVersion: string, signal?: AbortSignal): Promise<SonoImportPreview> => {
      const response = await request('', { method: 'POST', headers: json,
        body: JSON.stringify({ releaseId, editionId, sourceVersion }), signal }, 'sonovault-imports')
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('SonoVault review is missing its ETag; no import was attempted.')
      return { ...await response.json(), etag }
    },
    applySonoImport: async (id: string, etag: string, intent: SonoImportIntent, signal?: AbortSignal): Promise<SonoImportOutcome> =>
      (await request(`/${encodeURIComponent(id)}/apply`, { method: 'POST',
        headers: { ...json, 'If-Match': etag }, body: JSON.stringify(intent), signal }, 'sonovault-imports')).json(),
    createPseudoRelease: async (body: PseudoReleaseRequest, signal?: AbortSignal): Promise<PseudoReleaseOutcome> =>
      (await request('/pseudo-releases', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal }, 'media')).json(),
    providerRelease: async (id: string, edition?: string, signal?: AbortSignal): Promise<EnrichmentLookup> => {
      const query = edition ? `?${new URLSearchParams({ editionId: edition })}` : ''
      return (await request(`/provider-release/sonovault/${encodeURIComponent(id)}${query}`, { signal }, 'media')).json()
    },
    providerLookup: async (id: number, provider: 'beatport' | 'sonovault', searchByMetadata: boolean,
      signal?: AbortSignal): Promise<EnrichmentLookup> =>
      (await request(`/${id}/provider-lookup/${provider}`, { method: 'POST', headers: json,
        body: JSON.stringify({ searchByMetadata }), signal }, 'media')).json(),
    prepareManual: async (mediaId: number, recordingId: string, signal?: AbortSignal): Promise<ManualMediaReview> => {
      const response = await request('', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaId, recordingId }), signal }, 'manual-media-reviews')
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Manual review is missing its ETag; no assignment was attempted.')
      return { ...await response.json(), etag }
    },
    manualReview: async (id: string, signal?: AbortSignal): Promise<ManualMediaReview> => {
      const response = await request(`/${encodeURIComponent(id)}`, { signal }, 'manual-media-reviews')
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Manual review is missing its ETag.')
      return { ...await response.json(), etag }
    },
    applyManual: async (review: ManualMediaReview, signal?: AbortSignal): Promise<MediaLinkOutcome> =>
      (await request(`/${encodeURIComponent(review.id)}/apply`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'If-Match': review.etag },
        body: JSON.stringify({ confirmed: true }), signal }, 'manual-media-reviews')).json(),
    matchProposals: async (mediaIds: number[], signal?: AbortSignal): Promise<MediaMatchPlan> => {
      const response = await request('', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaIds }), signal }, 'media-match-proposals')
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Media proposals are missing their ETag; reload before accepting.')
      return { ...await response.json(), etag }
    },
    prepareMatches: async (plan: MediaMatchPlan, selections: MediaMatchSelection[], signal?: AbortSignal): Promise<MediaMatchReview> => {
      const response = await request('', { method: 'POST', headers: { 'Content-Type': 'application/json', 'If-Match': plan.etag },
        body: JSON.stringify({ mediaIds: plan.files.map(f => f.media.id), selections }), signal }, 'media-match-reviews')
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Verified media batch is missing its ETag; no acceptance was attempted.')
      return { ...await response.json(), etag }
    },
    matchReview: async (id: string, signal?: AbortSignal): Promise<MediaMatchReview> => {
      const response = await request(`/${encodeURIComponent(id)}`, { signal }, 'media-match-reviews')
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Media batch outcome is missing its ETag.')
      return { ...await response.json(), etag }
    },
    acceptMatches: async (review: MediaMatchReview, signal?: AbortSignal): Promise<MediaMatchOutcome> =>
      (await request(`/${encodeURIComponent(review.id)}/apply`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'If-Match': review.etag },
        body: JSON.stringify({ confirmed: true }), signal }, 'media-match-reviews')).json(),
    list: async (query: URLSearchParams, signal?: AbortSignal): Promise<{ items: MediaInventoryItem[]; total: number; page: number; pageSize: number; libraries: string[]; warnings: string[]; groups?: MediaGroup[]; groupTotal?: number; libraryNames?: Record<string, string> }> =>
      (await request(`?${query}`, { signal }, 'media')).json(),
    candidates: async (id: number, signal?: AbortSignal): Promise<{ media: MediaInventoryItem; candidates: MediaRecordingCandidate[]; linkedRecordingId: string | null }> =>
      (await request(`/${id}/candidates`, { signal }, 'media')).json(),
    prepare: async (id: number, recordingId: string, signal?: AbortSignal): Promise<MediaLinkReview> => {
      const response = await request(`/${id}/link-reviews`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recordingId }), signal }, 'media')
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Media review is missing its ETag; linking is unavailable.')
      return { ...await response.json(), etag }
    },
    apply: async (review: MediaLinkReview, reason: string, confirmed: boolean, signal?: AbortSignal): Promise<MediaLinkOutcome> =>
      (await request(`/${encodeURIComponent(review.id)}/apply`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'If-Match': review.etag }, body: JSON.stringify({ reason, confirmed }), signal }, 'media-link-reviews')).json(),
    linked: async (id: string, signal?: AbortSignal): Promise<{ id: string; path: string; sha256: string | null; linkedAt: string | null;
      library?: string | null; libraryName?: string | null; format?: string | null; fingerprintKey?: string | null;
      verifiedAtLink?: boolean | null }[]> =>
      (await request(`/${encodeURIComponent(id)}/media`, { signal }, 'recordings')).json(),
    releaseSearch: async (q: string, page: number, signal?: AbortSignal): Promise<GroupPage<CatalogRelease>> =>
      (await request(`?${new URLSearchParams({ q, page: String(page) })}`, { signal }, 'releases')).json(),
    prepareRelease: async (groupKey: string, releaseId: string, signal?: AbortSignal): Promise<MediaReleaseReview> => {
      const response = await request('', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupKey, releaseId }), signal }, 'media-release-reviews')
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Media Release review is missing its ETag.')
      return { ...await response.json(), etag }
    },
    applyRelease: async (review: MediaReleaseReview, reason: string, confirmed: boolean, signal?: AbortSignal): Promise<MediaReleaseAssociation> =>
      (await request(`/${encodeURIComponent(review.id)}/apply`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'If-Match': review.etag }, body: JSON.stringify({ reason, confirmed }), signal }, 'media-release-reviews')).json(),
    releaseGroups: async (id: string, signal?: AbortSignal): Promise<MediaReleaseAssociation[]> =>
      (await request(`/${encodeURIComponent(id)}/media-groups`, { signal }, 'releases')).json(),
    reconcile: async (groupKey: string, releaseId: string, signal?: AbortSignal): Promise<MediaReconciliationPlan> => {
      const response = await request(`?${new URLSearchParams({ groupKey, releaseId })}`, { signal }, 'media-reconciliation')
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Release track proposals are missing their ETag.')
      return { ...await response.json(), etag }
    },
    prepareReconciliation: async (plan: MediaReconciliationPlan, selections: MediaTrackSelection[], signal?: AbortSignal): Promise<MediaReconciliationReview> => {
      const response = await request('', { method: 'POST', headers: { 'Content-Type': 'application/json', 'If-Match': plan.etag },
        body: JSON.stringify({ groupKey: plan.groupKey, releaseId: plan.releaseId, selections }), signal }, 'media-reconciliation-reviews')
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Verified reconciliation is missing its ETag; no links have been accepted.')
      return { ...await response.json(), etag }
    },
    reconciliationReview: async (id: string, signal?: AbortSignal): Promise<MediaReconciliationReview> => {
      const response = await request(`/${encodeURIComponent(id)}`, { signal }, 'media-reconciliation-reviews')
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Reconciliation review is missing its ETag.')
      return { ...await response.json(), etag }
    },
    applyReconciliation: async (review: MediaReconciliationReview, reason: string, confirmed: boolean, signal?: AbortSignal): Promise<MediaReconciliationOutcome> =>
      (await request(`/${encodeURIComponent(review.id)}/apply`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'If-Match': review.etag }, body: JSON.stringify({ reason, confirmed }), signal }, 'media-reconciliation-reviews')).json(),
    libraries: async (signal?: AbortSignal): Promise<MediaLibrarySettings> => {
      const response = await request('', { signal }, 'media-libraries')
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Library settings are missing their ETag.')
      return { ...await response.json(), etag }
    },
    saveLibraries: async (settings: MediaLibrarySettings, libraries: MediaLibrarySetting[], confirmed: boolean, signal?: AbortSignal): Promise<MediaLibrarySettings> => {
      const response = await request('', { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'If-Match': settings.etag },
        body: JSON.stringify({ libraries, confirmed }), signal }, 'media-libraries')
      const etag = response.headers.get('ETag')
      if (!etag) throw new Error('Saved library settings are missing their ETag; reload to check the saved state.')
      return { ...await response.json(), etag }
    },
  }
  return { dataProvider, authProvider, sessionClient: { status: sessionStatus }, mergeClient, artworkClient, releaseArtworkClient, artistArtworkClient, backupsClient, relationshipsClient, groupClient, beatportClient, purchaseReleaseClient, releaseImportClient, releaseClient, artistClient, trackClient, enrichmentClient, mediaClient, remoteInventoryClient }
}

export const { dataProvider, authProvider, sessionClient, mergeClient, artworkClient, releaseArtworkClient, artistArtworkClient, backupsClient, relationshipsClient, groupClient, beatportClient, purchaseReleaseClient, releaseImportClient, releaseClient, artistClient, trackClient, enrichmentClient, mediaClient, remoteInventoryClient } = createCatalogClient()

export type RemoteInventoryPage = {
  items: { ownerId: string; deviceId: string; mediaFileId: number; path: string; title: string | null; artist: string | null;
    album: string | null; label: string | null; release: string | null; format: string | null; scannedUtc: string; version: string;
    mix?: string | null; isrc?: string | null; durationSeconds?: number | null; sizeBytes?: number; lastModifiedUtc?: string | null; tags?: MediaFileTags | null }[]
  total: number
  page: number
  pageSize: number
  devices: string[]
}
export type RemoteInventoryKey = { ownerId: string; deviceId: string; mediaFileId: number }
export type RemoteMatchProposal = { key: RemoteInventoryKey; version: string; linkedRecordingId: string | null;
  suggestedRecordingId: string | null; candidates: { recordingId: string; title: string | null; mix: string | null;
    status: string; evidence: string[]; blockers: string[] }[] }
export type RemoteMatchSelection = { key: RemoteInventoryKey; version: string; recordingId: string }
export interface RemotePseudoRequest {
  operationId: string; title: string; catalogNumber: string | null
  releaseId?: string; releaseVersion?: string
  items: { key: RemoteInventoryKey; version: string; recordingId: string | null; copyOfIndex: number | null
    title: string | null; mix: string | null; artistId: string | null; newArtist: string | null }[]
}
