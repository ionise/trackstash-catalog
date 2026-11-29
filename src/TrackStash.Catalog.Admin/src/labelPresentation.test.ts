import { describe, expect, it } from 'vitest'
import { artistLinks, countryPresentation, labelLinks, linkPresentation, recordingLinks, releaseLinks } from './labelPresentation'

describe('label presentation', () => {
  it('shows SonoVault destinations once, preferring the reported Beatport URL over a generated one', () => {
    const externalLinks = [
      { source: 'spotify', externalId: 'abc', url: 'https://open.spotify.com/track/abc' },
      { source: 'beatport', externalId: '7', url: 'https://www.beatport.com/track/-/7' },
      { source: 'spotify', externalId: 'abc', url: 'https://open.spotify.com/track/abc' },
    ]
    const links = recordingLinks({ title: 'Tune', externalReferences: [
      { source: 'sonovault', externalId: '1', isPrimary: false, externalLinks },
      { source: 'beatport', externalId: '7', isPrimary: true },
    ] })
    expect(links.map(link => link.url)).toEqual([externalLinks[0].url, externalLinks[1].url])
    expect(linkPresentation(links[0]).service).toBe('Spotify')
    expect(links[0].title).toContain('via SonoVault')
    for (const [source, url, service] of [
      ['applemusic', 'https://music.apple.com/song/1', 'Apple Music'],
      ['tidal', 'https://tidal.com/browse/track/1', 'Tidal'],
    ]) expect(linkPresentation({ kind: source, url, title: null }).service).toBe(service)
  })

  it('rejects unsafe stored SonoVault destinations rather than rendering a link', () => {
    expect(() => recordingLinks({ title: 'Tune', externalReferences: [
      { source: 'sonovault', externalId: '1', isPrimary: false,
        externalLinks: [{ source: 'spotify', externalId: 'abc', url: 'javascript:alert(1)' }] },
    ] })).toThrow()
  })
  it('generates Release links for numeric provider IDs only, preferred first and without fetching', () => {
    const record = { id: 'r', title: 'Blöck House', version: 'v', catalogNumber: null, upc: null, publishDate: null, newReleaseDate: null, labels: [], credits: [],
      externalReferences: [{ source: 'beatport', externalId: '22', isPrimary: false }, { source: 'Beatport', externalId: '11', isPrimary: true },
        { source: 'beatport', externalId: '11', isPrimary: false }, { source: 'beatport', externalId: '../bad', isPrimary: true }] }
    expect(releaseLinks(record).map(l => l.url)).toEqual(['https://www.beatport.com/release/block-house/11', 'https://www.beatport.com/release/block-house/22'])
    expect(releaseLinks({ ...record, title: null })[0].url).toBe('https://www.beatport.com/release/release/11')
    expect(releaseLinks({ ...record, externalReferences: [] })).toEqual([])
  })
  it('generates Artist provider links safely, retains multiple identities and prefers curated URLs', () => {
    const artist = { id: 'artist', name: 'Ärtist & Friends', sortName: null, kind: 'person', identityStatus: 'unresolved_compound', version: 'v1', aliases: [],
      externalReferences: [{ source: 'beatport', externalId: '22', isPrimary: true }, { source: 'beatport', externalId: '11', isPrimary: false },
        { source: 'beatport', externalId: '../bad', isPrimary: false }, { source: 'beatport', externalId: '22', isPrimary: false }] }
    expect(artistLinks(artist).map(link => link.url)).toEqual(['https://www.beatport.com/artist/artist-friends/22', 'https://www.beatport.com/artist/artist-friends/11'])
    const curated = { kind: 'beatport', url: 'https://www.beatport.com/artist/custom/22?ref=manual', title: 'Manual', sourceUrl: null }
    expect(artistLinks(artist, { biography: null, biographySourceUrl: null, favourite: false, notes: null, reviewStatus: 'unreviewed', links: [curated] })[0]).toEqual(curated)
    expect(artistLinks({ ...artist, name: null })[0].url).toBe('https://www.beatport.com/artist/artist/22')
  })
  it('derives distinct Beatport links preferred first without mutating curated data', () => {
    const record = {
      id: 'one', name: 'Univäck Records', sortName: null, version: 'v1',
      externalReferences: [
        { source: 'beatport', externalId: '254639', isPrimary: false },
        { source: 'beatport', externalId: '10955', isPrimary: true },
        { source: 'beatport', externalId: '10955', isPrimary: false },
        { source: 'beatport', externalId: '../bad', isPrimary: false },
        { source: 'discogs', externalId: '999', isPrimary: false },
      ],
    }
    expect(labelLinks(record).map(link => link.url)).toEqual([
      'https://www.beatport.com/label/univack-records/10955',
      'https://www.beatport.com/label/univack-records/254639',
    ])
    expect(labelLinks({ ...record, name: null })[0].url).toContain('/label/label/10955')
    expect(labelLinks({ ...record, externalReferences: undefined })).toEqual([])
  })

  it('keeps a manually supplied Beatport URL in preference to a generated URL for the same ID', () => {
    const link = { kind: 'beatport', url: 'https://www.beatport.com/label/custom-name/10955?ref=test', title: 'Curated', sourceUrl: null }
    const record = {
      id: 'one', name: 'Label', sortName: null, version: 'v1',
      profile: { description: null, countryCode: null, city: null, foundedYear: null, lifecycleStatus: 'unknown',
        notes: null, favourite: false, reviewStatus: 'unreviewed', links: [link] },
      externalReferences: [{ source: 'beatport', externalId: '10955', isPrimary: true }],
    }
    expect(labelLinks(record)).toEqual([link])
    expect(record.profile.links).toEqual([link])
  })
  it('uses ISO country names and local flags, without guessing unsupported codes', () => {
    expect(countryPresentation('ES')).toMatchObject({ name: 'Spain', flag: expect.stringContaining('es.svg') })
    expect(countryPresentation('NZ')).toMatchObject({ name: 'New Zealand', flag: expect.stringContaining('nz.svg') })
    expect(countryPresentation('ZZ')).toEqual({ name: 'ZZ', flag: undefined })
    expect(countryPresentation('EU')).toEqual({ name: 'EU', flag: undefined })
    expect(countryPresentation(null)).toBeUndefined()
    expect(countryPresentation('')).toBeUndefined()
  })

  it('recognises actual service hosts and distinguishes link destinations', () => {
    expect(linkPresentation({ url: 'https://label.bandcamp.com/music', kind: 'other', title: 'Releases' }))
      .toEqual({ service: 'Bandcamp', label: 'Bandcamp: Releases (label.bandcamp.com/music)' })
    expect(linkPresentation({ url: 'https://ra.co/labels/1', kind: 'other', title: null }).service).toBe('Resident Advisor')
    expect(linkPresentation({ url: 'https://discogs.com.example.test', kind: 'other', title: null }).service).toBeUndefined()
    expect(linkPresentation({ url: 'https://notdiscogs.com', kind: 'other', title: null }).service).toBeUndefined()
    expect(linkPresentation({ url: 'https://example.test', kind: 'official', title: null }).label).toBe('Official website (example.test)')
    expect(linkPresentation({ url: 'https://example.test/?id=2', kind: 'other', title: null }).label).toContain('?id=2')
  })

  it('rejects unsafe URLs explicitly', () => {
    for (const url of ['javascript:alert(1)', 'https://user:pass@example.test', '/relative']) {
      expect(() => linkPresentation({ url, kind: 'other', title: null })).toThrow()
    }
  })
})
