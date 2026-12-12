import assert from 'node:assert/strict';

// The original starts on its standard calculator. The extracted page opens
// directly to the converter. All subsequent actions and assertions are shared.
export async function run(page, { mode }) {
  if (mode === 'source') {
    // SwiftCalc hides the label on narrow screens but keeps the icon button.
    await page.locator('button').filter({ hasText: /^Convert$/ }).click();
  }

  const button = name => page.getByRole('button', { name, exact: true });
  const amount = page.getByPlaceholder('Enter value');
  const units = page.getByRole('combobox');
  const result = page.locator('p').filter({ hasText: /^Result:/ });
  const readings = [];

  async function record(equation) {
    const expected = `Result: ${equation}`;
    await page.getByText(expected, { exact: true }).waitFor({ state: 'visible' });
    const text = (await result.innerText()).trim();
    assert.equal(text, expected);
    readings.push({
      amount: await amount.inputValue(),
      from: await units.first().inputValue(),
      to: await units.last().inputValue(),
      text,
    });
  }

  await record('1 m = 0.001 km');
  assert.equal(await units.count(), 2);
  // Catch a missing Tailwind build, even if the controls still work.
  const display = await button('Temperature').evaluate(el => getComputedStyle(el.parentElement).display);
  assert.equal(display, 'grid', 'SwiftCalc category grid should use the original stylesheet');

  await units.first().selectOption('Centimeter');
  await units.last().selectOption('Inch');
  await amount.fill('2.54');
  await record('2.54 cm = 1 in');
  await button('⇄').click();
  await record('2.54 in = 6.4516 cm');

  await button('Temperature').click();
  await amount.fill('37');
  await record('37 °C = 98.6 °F');
  await amount.fill('-40');
  await record('-40 °C = -40 °F');
  await units.last().selectOption('Kelvin');
  await record('-40 °C = 233.15 K');
  await button('100 °C → 373.15 K').click();
  await record('100 °C = 373.15 K');
  return { readings };
}
