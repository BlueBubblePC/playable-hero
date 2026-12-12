import assert from 'node:assert/strict'

export async function run(page, { mode }) {
  if (mode === 'source') {
    await page.getByRole('link', { name: 'CSV to JSON Converter', exact: true }).click()
    // The router exposes a temporary copy of the next tool during the exit
    // animation. Wait for the incoming page before typing into its textarea.
    await page.waitForFunction(() => {
      const route = document.querySelector('main > div > div')
      return route?.querySelector('textarea') && !route.getAnimations().length &&
        route.style.opacity === '1' && route.style.transform === 'none'
    })
  }
  const converter = page.getByRole('region', { name: 'CSV and JSON converter' })
  const field = converter.getByLabel('CSV input')
  const output = converter.locator('pre')
  const direction = converter.getByRole('group', { name: 'Conversion direction' })
  assert.equal(await direction.evaluate(el => getComputedStyle(el).display), 'flex')
  const csv = 'id,note\n001,"red, blue"\n002,"line 1\nline 2"'
  await field.fill(csv)
  await output.waitFor({ state: 'visible' })
  const records = JSON.parse(await output.textContent())
  assert.deepEqual(records, [{ id: '001', note: 'red, blue' }, { id: '002', note: 'line 1\nline 2' }])

  const header = converter.getByRole('checkbox', { name: 'First row is header' })
  await header.uncheck()
  const rows = JSON.parse(await output.textContent())
  assert.deepEqual(rows, [['id', 'note'], ['001', 'red, blue'], ['002', 'line 1\nline 2']])

  await header.check()
  await field.fill('code,code\nA,B')
  const error = await converter.getByRole('status').innerText()
  assert.equal(error, 'Header names must be unique.')
  await converter.getByRole('button', { name: 'JSON to CSV' }).click()
  await converter.getByLabel('JSON input').fill(JSON.stringify(records))
  const roundTrip = await output.textContent()
  assert.equal(roundTrip, csv)
  await converter.getByLabel('Delimiter').selectOption({ label: 'Tab' })
  const tabSeparated = await output.textContent()
  assert.equal(tabSeparated, 'id\tnote\n001\tred, blue\n002\t"line 1\nline 2"')
  return { records, rows, error, roundTrip, tabSeparated }
}
