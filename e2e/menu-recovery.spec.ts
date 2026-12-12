import { test, expect } from './fixtures';
import { installVeraStubs } from './vera-fixtures';

const unavailable = {
  status: 500,
  json: { message: 'Temporary server error' },
  headers: { 'access-control-allow-origin': '*' },
};

for (const [venue, category, dish] of [
  ['lasoul', 'food', 'La Soul Burger'],
  ['veraitalia', 'pizza-napoletana', 'Truffle Pizza'],
]) {
  for (const table of ['categories', 'subcategories', 'menu_items']) {
    test(venue + ' retries failed ' + table + ' while online', async ({ page }) => {
      if (venue === 'veraitalia') await installVeraStubs(page);
      let fail = true;
      let attempts = 0;
      let empty = 0;
      await page.route('**/rest/v1/**', async route => {
        const url = new URL(route.request().url());
        const filter = url.searchParams.get('subcategory_id');
        if (filter === 'in.()') empty++;
        if (url.pathname.endsWith('/' + table) && (table !== 'menu_items' || filter)) {
          attempts++;
          if (fail) return route.fulfill(unavailable);
        }
        await route.fallback();
      });
      await page.goto('/menu/' + venue + '/' + category + '/');
      const retry = page.getByRole('button', { name: 'Try again' });
      await expect(retry).toBeVisible();
      expect(await page.evaluate(() => navigator.onLine)).toBe(true);
      await expect(page.getByRole('alert')).not.toContainText('Check your connection');
      const beforeRetry = attempts;
      fail = false;
      await retry.click();
      await expect(page.getByText(dish).first()).toBeVisible();
      expect(attempts).toBeGreaterThan(beforeRetry);
      expect(empty).toBe(0);
    });
  }
}

test('menu search can retry without retyping', async ({ page }) => {
  let fail = true;
  await page.route('**/rest/v1/rpc/guest_search_menu', route => fail
    ? route.fulfill(unavailable)
    : route.fallback());
  await page.goto('/menu/lasoul/');
  await page.getByRole('searchbox').fill('burger');
  const retry = page.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeVisible();
  fail = false;
  await retry.click();
  await expect(page.locator('[data-search-results]')).toContainText('La Soul Burger');
});

test('a failed refresh keeps the last menu readable and retries in place', async ({ page }) => {
  let fail = false;
  await page.route('**/rest/v1/menu_items**', route => {
    const filtered = new URL(route.request().url()).searchParams.has('subcategory_id');
    return fail && filtered ? route.fulfill(unavailable) : route.fallback();
  });
  await page.goto('/menu/lasoul/food/');
  const dish = page.getByText('La Soul Burger').first();
  await expect(dish).toBeVisible();
  await page.getByRole('button', { name: 'Back to menu' }).first().click();
  const food = page.getByRole('heading', { level: 2, name: 'Food' });
  await expect(food).toBeVisible();
  // A guest returns after the five-minute cache freshness window.
  await page.evaluate(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 6 * 60_000;
  });
  fail = true;
  await food.click();
  await expect(page.getByText('LS-D-500')).toBeVisible();
  await expect(page.getByText(/Prices and availability may have changed/)).toBeVisible();
  await expect(dish).toBeVisible();
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('LS-D-500')).toHaveCount(0);
  await expect(dish).toBeVisible();
});

test('a stalled request ends with a usable retry', async ({ page }) => {
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/rest/v1/categories**', async route => {
    await held;
    await route.fallback();
  }, { times: 1 });
  await page.goto('/menu/lasoul/');
  try {
    await expect(page.getByText('LS-C-TIME')).toBeVisible({ timeout: 16_000 });
  } finally {
    release();
  }
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Food' })).toBeVisible();
});

test('search diagnostics omit the guest query, table token and server message', async ({ page }) => {
  await installVeraStubs(page);
  await page.route('**/rest/v1/rpc/guest_search_menu', route =>
    route.fulfill({ ...unavailable, status: 403, json: { message: 'private-error' } }));
  await page.goto('/menu/veraitalia/?token=private-token');
  await page.getByRole('searchbox').fill('private-query');
  await expect(page.getByText('VI-Q-403')).toBeVisible();
  const read = () => page.evaluate(() => sessionStorage.getItem('menu-last-failure'));
  await expect.poll(read).toContain('search');
  const record = await read();
  expect(record).not.toContain('private');
  expect(JSON.parse(record!)).toMatchObject({ venue: 'VI', part: 'search', result: 403, cached: false });
});

test('an offline hint alone does not block a working menu request', async ({ page }) => {
  await page.goto('/menu/lasoul/');
  await expect(page.getByRole('heading', { name: 'Food' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await page.getByRole('heading', { name: 'Food' }).click();
  await expect(page.getByText('La Soul Burger').first()).toBeVisible();
});
