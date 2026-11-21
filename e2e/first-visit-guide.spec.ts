import { test, expect, seedSession } from './fixtures';
import type { Page } from '@playwright/test';

/**
 * The first-visit guide: "you can order from your phone", once, for a guest at
 * a table (src/components/guest/FirstVisitGuideRules.ts).
 *
 * Every other spec starts with the guide already seen (fixtures.ts,
 * `guideSeen`); here it is not. Which side of the 50/50 test a new phone lands
 * on is pinned by fixing Math.random before the app starts.
 */
test.use({ guideSeen: false });

const pinRandom = (page: Page, value: number) =>
  page.addInitScript((v) => { Math.random = () => v; }, value);

const guide = (page: Page) => page.getByTestId('first-visit-guide');
const howToOrder = (page: Page) => page.getByRole('button', { name: /How to order|Kako naručiti|طريقة الطلب/ });
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lasoul-guide') ?? 'null'));

/** The analytics batch that carries `event`, read off the wire. */
async function sentEvent(page: Page, event: string) {
  const request = await page.waitForRequest((r) => r.url().includes('/rpc/record_analytics_events')
    && (r.postData() ?? '').includes(`"${event}"`), { timeout: 20_000 });
  const body = JSON.parse(request.postData() ?? '{}') as { _events: { event: string; props: Record<string, unknown> }[] };
  return body._events.find((e) => e.event === event)!;
}

test.describe('first visit at a table', () => {
  test('the guide opens by itself, walks three steps, and Start ordering leaves the guest on the menu', async ({ page }) => {
    await pinRandom(page, 0.1); // the "show" side
    await seedSession(page);
    await page.goto('/menu/lasoul/?table=7');

    await expect(guide(page)).toBeVisible();
    await expect(guide(page)).toContainText('Order from your phone');
    await expect(guide(page).getByRole('button', { name: 'Start ordering' })).toHaveCount(0);
    await guide(page).getByRole('button', { name: 'Next' }).click();
    await expect(guide(page)).toContainText('Straight to the kitchen');
    await guide(page).getByRole('button', { name: 'Next' }).click();
    await expect(guide(page)).toContainText('Pay at the table');
    await expect(guide(page)).toContainText('tap Request bill');
    await guide(page).getByRole('button', { name: 'Start ordering' }).click();

    await expect(guide(page)).toHaveCount(0);
    await expect(page.getByText('Table 7').first()).toBeVisible();
    expect(await stored(page)).toMatchObject({ arm: 'show', outcome: 'finished' });

    // A second visit: never again by itself, and "How to order" brings it back.
    await page.reload();
    await expect(page.getByText('Table 7').first()).toBeVisible();
    await page.waitForTimeout(1200);
    await expect(guide(page)).toHaveCount(0);
    await howToOrder(page).click();
    await expect(guide(page)).toBeVisible();
    // A dialog ignores an Escape pressed within milliseconds of opening (faster than a person); try until it lands.
    await expect(async () => {
      await page.keyboard.press('Escape');
      await expect(guide(page)).toHaveCount(0, { timeout: 500 });
    }).toPass({ timeout: 5_000 });
    // The first answer is the one kept.
    expect(await stored(page)).toMatchObject({ outcome: 'finished' });
  });

  test('Skip and Escape put it away for good, and record that it was skipped', async ({ page }) => {
    await pinRandom(page, 0.1);
    await seedSession(page);
    await page.goto('/menu/lasoul/?table=7');
    await expect(guide(page)).toBeVisible();
    await expect(async () => {
      await page.keyboard.press('Escape');
      await expect(guide(page)).toHaveCount(0, { timeout: 500 });
    }).toPass({ timeout: 5_000 });
    expect(await stored(page)).toMatchObject({ outcome: 'skipped' });
    await page.reload();
    await page.waitForTimeout(1200);
    await expect(guide(page)).toHaveCount(0);
  });

  test('it speaks the guest\'s language, and Arabic reads right to left', async ({ page }) => {
    await pinRandom(page, 0.1);
    await seedSession(page);
    await page.goto('/menu/lasoul/?table=7');
    await expect(guide(page)).toBeVisible();
    await guide(page).getByRole('button', { name: 'العربية' }).click();
    await expect(guide(page)).toHaveAttribute('dir', 'rtl');
    await expect(guide(page)).toContainText('اطلب من هاتفك');
    await guide(page).getByRole('button', { name: 'Bosanski' }).click();
    await expect(guide(page)).toContainText('Naručite s telefona');
  });

  test('every event from this phone carries its side of the test', async ({ page }) => {
    await pinRandom(page, 0.1);
    await seedSession(page);
    const menuViewed = sentEvent(page, 'menu_viewed');
    await page.goto('/menu/lasoul/?table=7');
    expect((await menuViewed).props).toMatchObject({ guide_arm: 'show', guide_visit: 1 });
  });
});

test.describe('the other side of the test, and where it never opens', () => {
  test('a phone on the hold side never sees it by itself, but How to order is there', async ({ page }) => {
    await pinRandom(page, 0.9); // the "hold" side
    await seedSession(page);
    const menuViewed = sentEvent(page, 'menu_viewed');
    await page.goto('/menu/lasoul/?table=7');
    expect((await menuViewed).props).toMatchObject({ guide_arm: 'hold', guide_visit: 1 });
    await page.waitForTimeout(1200);
    await expect(guide(page)).toHaveCount(0);
    await howToOrder(page).click();
    await expect(guide(page)).toBeVisible();
  });

  test('never in Menu only', async ({ page, state }) => {
    state.serviceStatus = { ...state.serviceStatus, menu_only: true };
    await pinRandom(page, 0.1);
    await seedSession(page);
    await page.goto('/menu/lasoul/?table=7');
    await expect(page.getByRole('heading', { name: /Food|Hrana/ }).first()).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(guide(page)).toHaveCount(0);
    await expect(howToOrder(page)).toHaveCount(0);
  });

  test('never while ordering is paused', async ({ page, state }) => {
    state.serviceStatus = { ...state.serviceStatus, ordering_enabled: false };
    await pinRandom(page, 0.1);
    await seedSession(page);
    await page.goto('/menu/lasoul/?table=7');
    await expect(page.getByText('Table 7').first()).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(guide(page)).toHaveCount(0);
  });

  test('never on the public menu without a table', async ({ page }) => {
    await pinRandom(page, 0.1);
    await page.goto('/menu/lasoul/');
    await expect(page.getByRole('heading', { name: /Food|Hrana/ }).first()).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(guide(page)).toHaveCount(0);
    await expect(howToOrder(page)).toHaveCount(0);
  });
});

test.describe('manners', () => {
  test('closing the guide gives focus back to where it was', async ({ page }) => {
    await pinRandom(page, 0.9); // hold side: opened by hand, from the button
    await seedSession(page);
    await page.goto('/menu/lasoul/?table=7');
    const button = howToOrder(page);
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(guide(page)).toBeVisible();
    await guide(page).getByRole('button', { name: 'Skip' }).click();
    await expect(guide(page)).toHaveCount(0);
    await expect(button).toBeFocused();
  });

  test('it waits for the language menu instead of opening on top of it', async ({ page }) => {
    await pinRandom(page, 0.1);
    await seedSession(page);
    await page.goto('/menu/lasoul/?table=7');
    await page.getByRole('button', { name: /^Change language/ }).click();
    await expect(page.getByRole('menu')).toBeVisible();
    await page.waitForTimeout(1500); // well past the 0.7 s it usually takes
    await expect(guide(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(guide(page)).toBeVisible({ timeout: 5_000 });
  });

  test('every control in it is at least 44 px', async ({ page }) => {
    await pinRandom(page, 0.1);
    await seedSession(page);
    await page.goto('/menu/lasoul/?table=7');
    await expect(guide(page)).toBeVisible();
    const small = await guide(page).getByRole('button').evaluateAll((els) =>
      els.map((e) => { const r = e.getBoundingClientRect(); return { n: e.textContent || e.getAttribute('aria-label'), w: Math.round(r.width), h: Math.round(r.height) }; })
        .filter((b) => b.w < 44 || b.h < 44));
    expect(small).toEqual([]);
  });
});
