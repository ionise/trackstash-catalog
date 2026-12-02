import { test, expect } from '@playwright/test'

const key = 'test-only-browser-key-not-a-production-secret'
const authorization = { Authorization: `Bearer ${key}` }

test('label list filters by saved SonoVault identity', async ({ page }) => {
  await page.route('**/api/v1/labels?**', route => {
    const filter = new URL(route.request().url()).searchParams.get('sonovault')
    return route.fulfill({ json: { items: filter === 'unlinked'
      ? [{ id: 'without', name: 'Unlinked Label', version: 'v1' }]
      : [{ id: 'with', name: 'Linked Label', version: 'v1' }], total: 1 } })
  })
  await page.goto('/admin/')
  await page.getByLabel('API key').fill(key)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(page.getByRole('cell', { name: 'Linked Label', exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'SonoVault identity' }).click()
  await page.getByRole('option', { name: 'Not linked to SonoVault' }).click()
  await expect(page.getByRole('cell', { name: 'Unlinked Label' })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Linked Label', exact: true })).toHaveCount(0)
})

test('trusted proxy sign-in opens the catalog and signs out through the gateway', async ({ page }) => {
  await page.route('**/api/v1/session', route => route.request().method() === 'DELETE'
    ? route.fulfill({ status: 204 })
    : route.fulfill({ json: {
      available: false, authenticated: true, proxyUser: 'approved-user',
      proxyLogoutPath: '/outpost.goauthentik.io/sign_out',
    } }))
  await page.route('**/api/v1/labels**', route => route.fulfill({
    json: { items: [{ id: 'gateway-label', name: 'Gateway Records', version: 'v1' }], total: 1 },
  }))
  await page.route('**/outpost.goauthentik.io/sign_out', route => route.fulfill({ body: 'Gateway sign-out' }))
  await page.goto('/admin/')
  await expect(page.getByRole('cell', { name: 'Gateway Records' })).toBeVisible()
  await expect(page.getByLabel('API key')).toBeHidden()
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByText('Logout', { exact: true }).click()
  await expect(page).toHaveURL(/\/outpost\.goauthentik\.io\/sign_out$/)
  await expect(page.getByText('Gateway sign-out')).toBeVisible()
})

test('native sign-in starts with the API-key alternative collapsed', async ({ page }) => {
  await page.route('**/api/v1/session', route => route.fulfill({ json: { available: true, authenticated: false } }))
  await page.goto('/admin/')

  await expect(page.getByLabel('Username')).toBeVisible()
  await expect(page.getByLabel('Password')).toBeVisible()
  const apiKey = page.getByLabel('API key')
  await expect(apiKey).toBeHidden()

  await page.getByRole('button', { name: 'Sign in with an API key instead' }).click()
  await expect(apiKey).toBeVisible()
  await apiKey.fill(key)
  await page.getByRole('button', { name: 'Hide API-key sign-in' }).click()
  await expect(apiKey).toBeHidden()
  await page.getByRole('button', { name: 'Sign in with an API key instead' }).click()
  await expect(apiKey).toHaveValue('')
})

for (const [mode, response] of [
  ['native login is disabled', { json: { available: false, authenticated: false } }],
  ['the session endpoint is missing', { status: 404 }],
] as const) {
  test(`API-key sign-in is directly visible when ${mode}`, async ({ page }) => {
    await page.route('**/api/v1/session', route => route.fulfill(response))
    await page.goto('/admin/')
    await expect(page.getByLabel('API key')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeVisible()
    await expect(page.getByLabel('Username')).toBeHidden()
  })
}

test('sign in, inspect, create, edit, clear sort name, and sign out on reload', async ({ page }) => {
  const browserErrors: string[] = []
  page.on('pageerror', error => browserErrors.push(error.message))
  await page.goto('/admin/')
  await page.getByLabel('API key').fill('incorrect')
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'A valid bearer API key is required' })).toBeVisible()
  await page.getByLabel('API key').fill(key)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(page.getByRole('cell', { name: 'Archive Label', exact: true })).toBeVisible()
  await page.getByRole('cell', { name: 'Archive Label', exact: true }).click()
  await expect(page.getByRole('link', { name: /^Beatport: Label 42/ })).toHaveAttribute('href', 'https://www.beatport.com/label/archive-label/42')
  await expect(page.getByRole('link', { name: /^Beatport: Label 42/ })).toHaveAttribute('target', '_blank')
  await expect(page.getByRole('link', { name: /^Beatport: Label 42/ })).toHaveAttribute('rel', 'noopener noreferrer')
  await page.getByRole('tab', { name: 'Details', exact: true }).click()
  await expect(page.getByText('Archive Alias', { exact: true })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'beatport', exact: true })).toBeVisible()
  await page.getByRole('menuitem').filter({ hasText: 'Labels' }).click()
  await page.getByRole('link', { name: 'Create', exact: true }).click()
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Browser Test Records')
  await page.getByRole('textbox', { name: 'Sort name', exact: true }).fill('Browser Sort')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Browser Test Records', { exact: true }).first()).toBeVisible()
  await page.getByRole('link', { name: 'Edit', exact: true }).click()
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Browser Edited Records')
  await page.getByRole('textbox', { name: 'Sort name', exact: true }).clear()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Browser Edited Records', { exact: true }).first()).toBeVisible()
  await expect(page).toHaveURL(/\/show$/)
  const storage = await page.evaluate(() => ({
    local: Object.values(localStorage), session: Object.values(sessionStorage),
  }))
  expect(JSON.stringify(storage)).not.toContain(key)
  const refreshed = await page.reload()
  expect(refreshed?.status()).toBe(200)
  await expect(page.getByLabel('API key')).toBeVisible().catch(async error => {
    throw new Error(`${String(error)}; URL: ${page.url()}; body: ${await page.locator('body').innerText()}; errors: ${browserErrors.join(';')}`)
  })
  expect(browserErrors).toEqual([])
})

test('stale edits are rejected without overwriting a competing edit', async ({ page, request }) => {
  const created = await request.post('/api/v1/labels', { headers: authorization, data: { name: 'Stale Browser Label' } })
  const label = await created.json()
  await page.goto(`/admin/#/labels/${label.id}`)
  await page.getByLabel('API key').fill(key)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Stale Browser Label')
  const competing = await request.patch(`/api/v1/labels/${label.id}`, {
    headers: { ...authorization, 'If-Match': created.headers().etag, 'Content-Type': 'application/merge-patch+json' },
    data: JSON.stringify({ name: 'Competing Edit' }),
  })
  expect(competing.status()).toBe(200)
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Must Not Overwrite')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText(/Your edit was not saved/)).toBeVisible()
  const stored = await request.get(`/api/v1/labels/${label.id}`, { headers: authorization })
  expect((await stored.json()).name).toBe('Competing Edit')
})

test('list search, pagination, sorting, and explicit logout work', async ({ page, request }) => {
  const browserErrors: string[] = []
  page.on('pageerror', error => browserErrors.push(error.message))
  for (let index = 0; index < 27; index++) {
    const response = await request.post('/api/v1/labels', {
      headers: authorization, data: { name: `Paging Label ${String(index).padStart(2, '0')}` },
    })

    expect(response.status()).toBe(201)
  }
  await page.goto('/admin/')
  await page.getByLabel('API key').fill(key)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('textbox', { name: 'Search names and aliases' }).fill('Paging Label')
  await expect(page.getByRole('cell', { name: 'Paging Label 00', exact: true })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Paging Label 26', exact: true })).not.toBeVisible()
  await page.getByRole('button', { name: 'Go to next page' }).click()
  await expect(page.getByRole('cell', { name: 'Paging Label 26', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Go to previous page' }).click()
  await page.getByRole('button', { name: 'Sort by name descending', exact: true }).click()
  await expect(page.getByRole('cell', { name: 'Paging Label 26', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByText('Logout', { exact: true }).click()
  await expect(page.getByLabel('API key')).toBeVisible()
  await page.goBack()
  await expect(page.getByLabel('API key')).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Paging Label 26', exact: true })).not.toBeVisible()
  expect(browserErrors).toEqual([])
})

test('review, cancel, and explicitly confirm a merge retaining three provider IDs', async ({ page, request }) => {
  await page.goto('/admin/#/labels/merge-survivor/show')
  await page.getByLabel('API key').fill(key)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'More actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Merge label...', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Find duplicate label').fill('Merge Duplicate')
  await dialog.getByRole('button', { name: 'Search candidates', exact: true }).click()
  await dialog.getByRole('button', { name: 'Review Merge Duplicate (merge-retired)', exact: true }).click()
  await expect(dialog.getByText('beatport: 10955 (preferred)', { exact: true })).toBeVisible()
  await expect(dialog.getByText('beatport: 254639', { exact: true })).toBeVisible()
  await expect(dialog.getByText('beatport: verified-third-test-id', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Confirm merge', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  expect((await request.get('/api/v1/labels/merge-retired', { headers: authorization })).status()).toBe(200)
  await page.getByRole('button', { name: 'More actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Merge label...', exact: true }).click()
  await dialog.getByRole('button', { name: 'Search candidates', exact: true }).click()
  await dialog.getByRole('button', { name: 'Review Merge Duplicate (merge-retired)', exact: true }).click()
  await dialog.getByLabel('Reason for merge').fill('Confirmed duplicate provider identities')
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: 'Confirm merge', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await page.getByRole('tab', { name: 'Details', exact: true }).click()
  await expect(page.getByRole('cell', { name: '254639', exact: true })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'verified-third-test-id', exact: true })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Merge Duplicate', exact: true })).toBeVisible()
  const retired = await request.get('/api/v1/labels/merge-retired', { headers: authorization, maxRedirects: 0 })
  expect(retired.status()).toBe(308)
  expect(retired.headers().location).toBe('/api/v1/labels/merge-survivor')
})

test('stale merge reviews fail without retry, and refresh requires confirmation again', async ({ page, request }) => {
  const created = await request.post('/api/v1/labels', { headers: authorization, data: { name: 'Merge Stale Survivor' } })
  const survivor = await created.json()
  const other = await request.post('/api/v1/labels', { headers: authorization, data: { name: 'Merge Stale Duplicate' } })
  const retired = await other.json()
  await page.goto(`/admin/#/labels/${survivor.id}/show`)
  await page.getByLabel('API key').fill(key)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'More actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Merge label...', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Find duplicate label').fill('Merge Stale Duplicate')
  await dialog.getByRole('button', { name: 'Search candidates', exact: true }).click()
  await dialog.getByRole('button', { name: `Review Merge Stale Duplicate (${retired.id})`, exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Confirm merge', exact: true })).toBeDisabled()
  await request.patch(`/api/v1/labels/${retired.id}`, {
    headers: { ...authorization, 'If-Match': other.headers().etag, 'Content-Type': 'application/merge-patch+json' },
    data: JSON.stringify({ name: 'Changed after merge review' }),
  })
  await dialog.getByLabel('Reason for merge').fill('Same identity')
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: 'Confirm merge', exact: true }).click()
  await expect(dialog.getByText(/reviewed state changed/)).toBeVisible()
  expect((await request.get(`/api/v1/labels/${retired.id}`, { headers: authorization })).status()).toBe(200)
  await dialog.getByRole('button', { name: 'Refresh preview', exact: true }).click()
  await expect(dialog.getByText(/Retire: Changed after merge review/)).toBeVisible()
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  await expect(dialog.getByLabel('Reason for merge')).toHaveValue('Same identity')
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
})

test('edit label information, personal metadata, and web links, then clear them', async ({ page, request }) => {
  const created = await request.post('/api/v1/labels', { headers: authorization, data: { name: 'Profile Browser Label' } })
  const label = await created.json()
  await page.goto(`/admin/#/labels/${label.id}`)
  await page.getByLabel('API key').fill(key)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('textbox', { name: 'Description', exact: true }).fill('Independent electronic label.')
  await page.getByRole('textbox', { name: 'Country code', exact: true }).fill('es')
  await page.getByRole('textbox', { name: 'City', exact: true }).fill('Seville')
  await page.getByRole('spinbutton', { name: 'Founded year', exact: true }).fill('2007')
  await page.getByRole('combobox', { name: 'Lifecycle status', exact: true }).click()
  await page.getByRole('option', { name: 'active', exact: true }).click()
  await page.getByRole('textbox', { name: 'Personal notes', exact: true }).fill('My favourite discoveries.')
  await page.getByRole('switch', { name: 'Favourite', exact: true }).check()
  await page.getByRole('combobox', { name: 'Review status', exact: true }).click()
  await page.getByRole('option', { name: 'reviewed', exact: true }).click()
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('combobox', { name: 'Link kind', exact: true }).click()
  await page.getByRole('option', { name: 'Official website', exact: true }).click()
  await page.getByRole('textbox', { name: 'URL', exact: true }).fill('https://example.test/label')
  await page.getByRole('textbox', { name: 'Link title', exact: true }).fill('Official label site')
  await page.getByRole('textbox', { name: 'Source URL', exact: true }).fill('https://musicbrainz.org/label/test')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page).toHaveURL(/\/show$/)
  await expect(page.getByText('Independent electronic label.', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Official website: Official label site (example.test/label)', exact: true })).toHaveAttribute('href', 'https://example.test/label')
  const stored = await (await request.get(`/api/v1/labels/${label.id}`, { headers: authorization })).json()
  expect(stored.profile).toMatchObject({ countryCode: 'ES', foundedYear: 2007, favourite: true, reviewStatus: 'reviewed', city: 'Seville' })
  await page.getByRole('link', { name: 'Edit', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Description', exact: true })).toHaveValue('Independent electronic label.')
  await page.getByRole('textbox', { name: 'Description', exact: true }).clear()
  await page.getByRole('textbox', { name: 'Country code', exact: true }).clear()
  await page.getByRole('spinbutton', { name: 'Founded year', exact: true }).clear()
  await page.getByRole('switch', { name: 'Favourite', exact: true }).uncheck()
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page).toHaveURL(/\/show$/)
  const cleared = await (await request.get(`/api/v1/labels/${label.id}`, { headers: authorization })).json()
  expect(cleared.profile).toMatchObject({ description: null, countryCode: null, foundedYear: null, favourite: false, links: [] })
  expect(cleared.profile.city).toBe('Seville')
})
