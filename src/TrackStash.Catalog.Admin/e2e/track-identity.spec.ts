import { expect, test } from '@playwright/test'

const key = 'test-only-browser-key-not-a-production-secret'

for (const resource of ['artists', 'releases'] as const) {
  test(`${resource} track evidence requires confirmation and supports removal`, async ({ page }) => {
    const id = resource === 'artists' ? 'release-fixture-artist' : 'release-fixture'
    const candidateId = resource === 'artists' ? '8' : '9'
    let linked = false
    let lookups = 0
    let inspections = 0
    let writes = 0
    let catalogVersion = ''
    await page.route('**/api/v1/tracks?*', route => route.fulfill({ json: {
      items: [{ placementId: 'placement', recordingId: 'recording', releaseId: 'release-fixture',
        title: 'Catalog track', releaseTitle: 'Catalog release', isrc: 'GBTEST000001',
        credits: [], recordingCredits: [], externalReferences: [{ source: 'beatport', externalId: '123', isPrimary: true }] }],
      total: 1, page: 1, pageSize: 25,
    } }))
    await page.route('**/api/v1/enrichment/sonovault/tracks/beatport/123', route => {
      lookups++
      return route.fulfill({ json: {
        evidenceId: 'evidence', beatportTrackId: '123', sonoVaultTrackId: '7', beatportIdConfirmed: true,
        title: 'Provider track', isrc: 'GBTEST000002', retrievedAt: '2026-01-01T00:00:00Z', links: [],
        warnings: ['Review the provider credits.'],
        artists: [{ name: 'Provider artist', role: 'primary', reference: { source: 'sonovault', externalId: '8' } }],
        releases: [{ id: '9', title: 'Representative release', labelName: 'Provider label' }],
      } })
    })
    await page.route(`**/api/v1/${resource}/${id}`, async route => {
      const response = await route.fetch()
      const body = await response.json()
      catalogVersion = body.version
      if (linked) body.externalReferences.push({ source: 'sonovault', externalId: candidateId, isPrimary: false })
      await route.fulfill({ response, json: body })
    })
    await page.route(`**/api/v1/${resource}/${id}/enrichment/sonovault/**`, route => {
      writes++
      if (route.request().method() === 'POST') {
        expect(route.request().postDataJSON()).toEqual({ candidateId, confirmed: true, evidenceId: 'evidence',
          releaseId: 'release-fixture', placementId: 'placement' })
        linked = true
      } else {
        expect(route.request().method()).toBe('DELETE')
        linked = false
      }
      return route.fulfill({ json: { changed: true, version: 'test-version' } })
    })
    if (resource === 'releases') await page.route(`**/api/v1/releases/${id}/enrichment/sonovault/candidates/9`, route => {
      inspections++
      return route.fulfill({ json: { query: { catalogVersion, lookupCandidateId: '9' }, warnings: [], candidates: [{
        metadata: { releaseDetails: { editions: [{ id: 'edition', title: 'Digital', source: 'beatport',
          externalId: '999001', catalogNumber: 'RELCAT001', barcode: '012345' }] } },
      }] } })
    })
    await page.goto(`/admin/#/${resource}/${id}/show?tab=Details`)
    await page.getByLabel('API key').fill(key)
    await page.getByRole('button', { name: 'Connect', exact: true }).click()
    const section = page.getByRole('region', { name: 'SonoVault track identity evidence' })
    await section.getByRole('combobox', { name: 'Catalog track' }).click()
    await page.getByRole('option', { name: /Catalog track.*Beatport 123/ }).click()
    expect(lookups).toBe(0)
    await section.getByRole('button', { name: 'Look up selected track' }).click()
    await expect(section.getByText('The catalog and SonoVault ISRCs differ.', { exact: false })).toBeVisible()
    await expect(section.getByText('Review the provider credits.')).toBeVisible()
    if (resource === 'releases') {
      await section.getByRole('button', { name: 'Inspect release editions 9 (1 SonoVault request)' }).click()
      await expect(section).toContainText('beatport: 999001')
      await expect(section).toContainText('barcode: 012345')
      expect(inspections).toBe(1)
    }
    await section.getByRole('button', { name: `Save identity ${candidateId}` }).click()
    const dialog = page.getByRole('dialog')
    if (resource === 'releases') await expect(dialog).toContainText('representative')
    expect(writes).toBe(0)
    await dialog.getByRole('button', { name: 'Save identity', exact: true }).click()
    await expect(section.getByRole('button', { name: `Remove identity ${candidateId}` })).toBeVisible()
    await section.getByRole('button', { name: `Remove identity ${candidateId}` }).click()
    await dialog.getByRole('button', { name: 'Remove identity', exact: true }).click()
    await expect(section.getByRole('button', { name: `Remove identity ${candidateId}` })).toHaveCount(0)
    expect(lookups).toBe(1)
    expect(writes).toBe(2)
  })
}
