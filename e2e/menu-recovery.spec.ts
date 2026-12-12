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
