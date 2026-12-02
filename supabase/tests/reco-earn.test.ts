/**
 * @vitest-environment node
 *
 * Suggestions that earn (20261121100000_reco_earn.sql), on La Soul's real
 * menu and house pairings:
 *
 *   - the Jeffreys test behind Weak (4%, 95%, 40 sightings first): the
 *     incomplete beta matches closed forms; 0 taken is Weak from 47
 *     sightings, 1 from 96, 2 from 137; 1 in 8 and 1 in 12 (pairs that
 *     converted live) are not; a pair never taken in 15 is demoted when its
 *     dish fails from every OTHER source, and a pair is never counted
 *     against itself;
 *   - applying it twice is safe, the policy is 'v3-earn', and with no order
 *     history the cart ranks exactly as before;
 *   - attach rates: what tables order anyway, per daypart, from orders, and
 *     the factor that discounts it, 1 with no record;
 *   - a house pairing never taken in 50 sightings is Weak in the admin and
 *     gives way in the cart; one taken often stays;
 *   - the dish page offers a true complement or nothing: filler (a coffee to
 *     complete a dessert) is gone except on one view in seven, which keeps
 *     learning, and coffee that breakfast tables order anyway ranks below
 *     what they do not;
 *   - after the meal, "any order → Tiramisu" no longer leads once tables
 *     show what they choose; a rule written for a section needs it on the
 *     table;
 *   - guardrails hold: nothing in the cart, nothing with a filtered allergen.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { actAs, laSoulDatabase, MENU_TABLE, type Db } from './harness/la-soul-menu';

const MIGRATIONS = path.join(__dirname, '..', 'migrations');
const migration = (file: string) => readFileSync(path.join(MIGRATIONS, file), 'utf8');

let db: Db;
const ids = new Map<string, string>();
const names = new Map<string, string>();
const id = (name: string) => {
  const v = ids.get(name.toLowerCase());
  if (!v) throw new Error(`not on the menu: ${name}`);
  return v;
};
const OWNER = '10000000-0000-0000-0000-0000000000e1';
const breathe = () => new Promise<void>((resolve) => { setImmediate(resolve); });

/**
 * A table asks once, as the card does; rolled back. After the meal the
 * dishes are what the table ate (an order served half an hour earlier) and
 * the cart is empty, as in the app.
 */
async function ask(cart: string[], at: string, placement = 'cart', allergens: string[] = [],
                   o: { session?: string; limit?: number } = {}): Promise<string[]> {
  await breathe();
  await db.exec('BEGIN');
  try {
    const now = `2026-10-21 ${at} Europe/Sarajevo`;
    await db.query(`SELECT set_config('lasoul.reco_now', $1, true)`, [now]);
    const session = o.session ?? crypto.randomUUID();
    const token = `e-${session.slice(0, 12)}`;
    await db.query(`INSERT INTO public.table_sessions(id, table_id, token, is_active, last_heartbeat_at)
                    VALUES ($1, $2, $3, true, now())`, [session, MENU_TABLE, token]);
    if (placement === 'after_meal') {
      const { rows: o } = await db.query<{ id: string }>(
        `INSERT INTO public.orders(table_session_id, total, status, payment_status, payment_method, released_to_kitchen_at, created_at)
         VALUES ($1, 0, 'served', 'unpaid', 'cash', $2::timestamptz - interval '45 minutes', $2::timestamptz - interval '45 minutes')
         RETURNING id`, [session, now]);
      for (const dish of cart) {
        await db.query(`INSERT INTO public.order_items(order_id, menu_item_id, quantity, unit_price, status, served_at)
                        SELECT $1, id, 1, price, 'served', $3::timestamptz - interval '30 minutes' FROM public.menu_items WHERE id = $2`,
        [o[0].id, id(dish), now]);
      }
    }
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM public.guest_get_recommendations($1, $2, $3::uuid[], $4, 'en', $6, $5::text[], '{}'::text[], '{}'::uuid[], NULL)`,
      [session, token, placement === 'after_meal' ? [] : cart.map(id), placement, allergens, o.limit ?? 4]);
    return rows.map((r) => names.get(r.id) ?? r.id);
  } finally {
    await db.exec('ROLLBACK');
  }
}

/** A finished visit `daysAgo` days back at `time` (Sarajevo): one order per round. */
async function visit(daysAgo: number, time: string, ...rounds: string[][]) {
  await breathe();
  const session = crypto.randomUUID();
  const { rows: t } = await db.query<{ t: string }>(
    `SELECT ((date_trunc('day', now() AT TIME ZONE 'Europe/Sarajevo') - make_interval(days => $1)) + $2::time)
             AT TIME ZONE 'Europe/Sarajevo' AS t`, [daysAgo, time]);
  const at = new Date(t[0].t);
  await db.query(`INSERT INTO public.table_sessions(id, table_id, token, is_active, last_heartbeat_at, opened_at)
                  VALUES ($1, $2, $3, false, $4, $4)`, [session, MENU_TABLE, `h-${session.slice(0, 12)}`, at.toISOString()]);
  for (const [n, round] of rounds.entries()) {
    if (!round.length) continue;
    const when = new Date(at.getTime() + n * 40 * 60_000).toISOString();
    const { rows: o } = await db.query<{ id: string }>(
      `INSERT INTO public.orders(table_session_id, total, status, payment_status, payment_method, released_to_kitchen_at, paid_at, created_at)
       VALUES ($1, 0, 'served', 'paid', 'cash', $2, $2, $2) RETURNING id`, [session, when]);
    for (const dish of round) {
      await db.query(`INSERT INTO public.order_items(order_id, menu_item_id, quantity, unit_price, status, served_at)
                      SELECT $1, id, 1, price, 'served', $3 FROM public.menu_items WHERE id = $2`, [o[0].id, id(dish), when]);
    }
  }
}

/** `shown` sightings of `item` offered for `source` at `placement`, `taken` of them paid. */
async function record(placement: string, source: string, item: string, shown: number, taken: number) {
  for (let i = 0; i < shown; i += 1) {
    await breathe();
    const session = crypto.randomUUID();
    // 15:00 Sarajevo: lunch, so it moves no morning or evening attach count.
    const at = `((date_trunc('day', now() AT TIME ZONE 'Europe/Sarajevo') - make_interval(days => ${1 + (i % 20)})) + time '15:00') AT TIME ZONE 'Europe/Sarajevo'`;
    await db.query(`INSERT INTO public.table_sessions(id, table_id, token, is_active, last_heartbeat_at, opened_at)
                    VALUES ($1, $2, $3, false, ${at}, ${at})`, [session, MENU_TABLE, `r-${session.slice(0, 12)}`]);
    const { rows: d } = await db.query<{ id: string }>(
      `INSERT INTO public.recommendation_decisions(session_id, placement, policy_version, candidates, chosen_item_id, source_item_id,
                                                  recommendation_type, action_probability, cart_value, created_at)
       VALUES ($1, $2, 'v3-profit', '[]'::jsonb, $3, $4, 'pair_with', 1, 16.5, ${at}) RETURNING id`,
      [session, placement, id(item), id(source)]);
    await db.query(`INSERT INTO public.recommendation_impressions(decision_id, seen_at) VALUES ($1, ${at})`, [d[0].id]);
    if (i < taken) {
      const { rows: o } = await db.query<{ id: string }>(
        `INSERT INTO public.orders(table_session_id, total, status, payment_status, payment_method, released_to_kitchen_at, paid_at, created_at)
         VALUES ($1, 0, 'served', 'paid', 'cash', ${at}, ${at}, ${at}) RETURNING id`, [session]);
      await db.query(`INSERT INTO public.order_items(order_id, menu_item_id, quantity, unit_price, status)
                      SELECT $1, id, 1, price, 'served' FROM public.menu_items WHERE id IN ($2, $3)`, [o[0].id, id(source), id(item)]);
      await db.query(`INSERT INTO public.suggestion_conversions(order_id, source_item_id, recommended_item_id, placement, quantity, line_total, decision_id, created_at)
                      SELECT $1, $2, $3, $4, 1, price, $5, ${at} FROM public.menu_items WHERE id = $3`,
      [o[0].id, id(source), id(item), placement, d[0].id]);
    }
  }
}

const refresh = async () => {
  await db.query(`SELECT set_config('lasoul.scheduled_job', 'on', false)`);
  try { return (await db.query<{ r: Record<string, unknown> }>(`SELECT public.refresh_menu_intelligence() AS r`)).rows[0].r; }
  finally { await db.query(`SELECT set_config('lasoul.scheduled_job', '', false)`); }
};

/** A session whose dish-page view follows the rule (`skips` false) or skips it (one in seven). */
async function sessionFor(skips: boolean): Promise<string> {
  for (;;) {
    const session = crypto.randomUUID();
    const { rows } = await db.query<{ d: string }>(
      `SELECT (('x' || substr(md5($1::text || ':dish-page'), 1, 8))::bit(32)::bigint % 7) AS d`, [session]);
    if ((Number(rows[0].d) === 0) === skips) return session;
  }
}

const CARTS: Array<[string[], string]> = [
  [['La Soul Burger'], '13:00'], [['Truffle Pasta'], '19:30'], [['Turkish Egg'], '09:30'],
  [['Caesar Salad with Chicken'], '13:00'], [['Cappuccino'], '16:30'], [['Lava Cake'], '16:30'],
  [['Truffle Risotto', 'Coca-Cola'], '20:00'], [['Mix Slider'], '21:00'], [['Cortado'], '16:30'],
];
const before = new Map<string, string[]>();

beforeAll(async () => {
  db = await laSoulDatabase();
  // The harness restates the ranker of 20261031120000; bring back the files after it.
  await db.exec(migration('20261116120000_reco_always_measured.sql'));
  await db.exec(migration('20261116130000_reco_learner_v4.sql'));
  const { rows } = await db.query<{ id: string; name: string }>(`SELECT id, btrim(name) AS name FROM public.menu_items`);
  for (const r of rows) { ids.set(r.name.toLowerCase(), r.id); names.set(r.id, r.name); }
  await db.exec(`UPDATE public.restaurant_settings SET reco_exploration = 0, reco_holdout_pct = 0, reco_auto_holdout_pct = 0;
    INSERT INTO auth.users(id) VALUES ('${OWNER}');
    INSERT INTO public.user_roles(user_id, role, venue_id) VALUES ('${OWNER}', 'admin', NULL);`);
  for (const [cart, at] of CARTS) before.set(`${cart.join('+')}@${at}`, await ask(cart, at));
  await db.exec(migration('20261121100000_reco_earn.sql'));
  await db.exec(migration('20261121100000_reco_earn.sql'));
}, 300_000);
afterAll(async () => { await db?.close(); });

describe('the test behind Weak', () => {
  it('the incomplete beta matches closed forms', async () => {
    const { rows } = await db.query<Record<string, number>>(`
      SELECT public.reco_beta_cdf(0.3, 1, 1) AS a, public.reco_beta_cdf(0.3, 3, 1) AS b,
             public.reco_beta_cdf(0.3, 1, 4) AS c, public.reco_beta_cdf(0.5, 7.5, 7.5) AS d,
             public.reco_beta_cdf(0.06, 0.5, 30.5) AS e, public.reco_beta_cdf(0.9, 2, 3) AS f`);
    const r = rows[0];
    expect(r.a).toBeCloseTo(0.3, 10);
    expect(r.b).toBeCloseTo(0.027, 10);
    expect(r.c).toBeCloseTo(1 - 0.7 ** 4, 10);
    expect(r.d).toBeCloseTo(0.5, 10);
    // I_x(2,3) = 1 - (1-x)^4 - 4x(1-x)^3 ... closed form for integer a, b.
    expect(r.f).toBeCloseTo(1 - (0.1 ** 4 + 4 * 0.9 * 0.1 ** 3), 10);
    expect(r.e).toBeGreaterThan(0.9);
  });

  it('0 taken is Weak from 47 sightings, 1 from 96, 2 from 137; the live converters are not', async () => {
    const { rows } = await db.query<Record<string, boolean>>(`
      SELECT public.reco_pair_weak(0, 46) AS a46, public.reco_pair_weak(0, 47) AS a47,
             public.reco_pair_weak(1, 95) AS b95, public.reco_pair_weak(1, 96) AS b96,
             public.reco_pair_weak(2, 136) AS c136, public.reco_pair_weak(2, 137) AS c137,
             public.reco_pair_weak(1, 8) AS live8, public.reco_pair_weak(1, 12) AS live12,
             public.reco_pair_weak(0, 39) AS young, public.reco_pair_weak(3, 60) AS good`);
    expect(rows[0]).toEqual({ a46: false, a47: true, b95: false, b96: true, c136: false, c137: true,
      live8: false, live12: false, young: false, good: false });
  });

  it('a pair is judged against the other sources of its dish, never against itself', async () => {
    const { rows } = await db.query<Record<string, boolean>>(`
      SELECT -- "Breakfast -> Cappuccino" on the dish page: 7 sources, 20 sightings each, 0 taken
             public.reco_pair_demoted(0, 20, 0, 140) AS failing,
             -- the live converter (1 in 12) of a dish failing from every other source
             public.reco_pair_demoted(1, 12, 1, 140) AS converter,
             -- a new source, seen 10 times
             public.reco_pair_demoted(0, 10, 0, 140) AS young,
             -- the only source: nothing else to judge the dish by
             public.reco_pair_demoted(0, 20, 0, 20) AS alone,
             -- a dish that does convert elsewhere
             public.reco_pair_demoted(0, 20, 9, 140) AS dish_ok`);
    expect(rows[0]).toEqual({ failing: true, converter: false, young: false, alone: false, dish_ok: false });
  });

  it('the dish-page rule skips one view in seven', async () => {
    const { rows } = await db.query<{ n: string }>(
      `SELECT count(*) AS n FROM generate_series(1, 700) g
        WHERE (('x' || substr(md5(gen_random_uuid()::text || ':dish-page'), 1, 8))::bit(32)::bigint % 7) = 0`);
    expect(Number(rows[0].n)).toBeGreaterThan(70);
    expect(Number(rows[0].n)).toBeLessThan(140);
  });
});

describe('applying it', () => {
  it('runs twice, names the policy v3-earn, and with no history ranks the cart as before', async () => {
    const { rows } = await db.query<{ v: string; l: string }>(
      `SELECT public.reco_policy_version() AS v, reco_learner AS l FROM public.restaurant_settings WHERE id = 1`);
    expect(rows[0]).toEqual({ v: 'v3-earn', l: 'v3' });
    for (const [cart, at] of CARTS) expect(await ask(cart, at), `${cart.join('+')} at ${at}`).toEqual(before.get(`${cart.join('+')}@${at}`));
  });

  it('with no record a dish page still completes the basket, as before', async () => {
    // Attach factor 1: nothing says tables order a drink anyway.
    const burger = await ask(['La Soul Burger'], '13:00', 'item', [], { session: await sessionFor(false), limit: 8 });
    expect(burger.length).toBeGreaterThan(0);
  });

  it('the attach factor is 1 with no record', async () => {
    const { rows } = await db.query<{ f: string }>(
      `SELECT public.reco_attach_factor(v.id, 'morning', 'hot_drink', 'item') AS f FROM public.venues v ORDER BY v.created_at LIMIT 1`);
    expect(Number(rows[0].f)).toBe(1);
  });

});

describe('with history', () => {
  beforeAll(async () => {
    // Eight weeks of mornings: breakfast with a cappuccino in the same round
    // at 4 tables in 5; orange juice at 1 in 5.
    for (let i = 0; i < 60; i += 1) {
      const food = i % 2 ? 'Turkish Egg' : 'Avocado on Toast';
      await visit(1 + (i % 50), '09:30', i % 5 === 4 ? [food, 'Fresh Orange Juice'] : [food, 'Cappuccino']);
    }
    // Evenings: a burger, then dessert at 2 tables in 5 (brownie or lava cake), coffee at 1 in 5.
    for (let i = 0; i < 50; i += 1) {
      const later = i % 5 < 2 ? [i % 2 ? 'Lava Cake' : 'Malt Brownie with Ice Cream'] : i % 5 === 2 ? ['Espresso'] : [];
      await visit(1 + (i % 45), '19:30', ['La Soul Burger', 'Coca-Cola'], later);
    }
    // The house pairing "Coffee → Butter Croissant" in the cart: 50 sightings, never taken.
    await record('cart', 'Cortado', 'Butter Croissant', 50, 0);
    // "Burgers → Regular Fries": taken 4 in 20.
    await record('cart', 'La Soul Burger', 'Regular Fries', 20, 4);
    const r = await refresh();
    expect(Number(r.attach_rows)).toBeGreaterThan(0);
  }, 600_000);

  it('counts what tables order anyway, per daypart', async () => {
    const { rows } = await db.query<{ daypart: string; grp: string; food_visits: number; with_grp: number; first_without: number; later_with: number }>(
      `SELECT daypart, grp, food_visits, with_grp, first_without, later_with FROM public.reco_attach_rates
        WHERE (daypart, grp) IN (('morning', 'hot_drink'), ('evening', 'sweet'), ('evening', 'hot_drink'))
        ORDER BY daypart, grp`);
    expect(rows).toEqual([
      { daypart: 'evening', grp: 'hot_drink', food_visits: 50, with_grp: 10, first_without: 50, later_with: 10 },
      { daypart: 'evening', grp: 'sweet', food_visits: 50, with_grp: 20, first_without: 50, later_with: 20 },
      { daypart: 'morning', grp: 'hot_drink', food_visits: 60, with_grp: 48, first_without: 12, later_with: 0 },
    ]);
    const { rows: f } = await db.query<{ coffee: string; juice: string }>(
      `SELECT public.reco_attach_factor(v.id, 'morning', 'hot_drink', 'item') AS coffee,
              public.reco_attach_factor(v.id, 'morning', 'cold_drink', 'item') AS juice
         FROM public.venues v ORDER BY v.created_at LIMIT 1`);
    // 48 of 60 morning tables order coffee anyway: a take is mostly not new money.
    expect(Number(f[0].coffee)).toBeLessThan(0.25);
    expect(Number(f[0].juice)).toBeGreaterThan(Number(f[0].coffee) + 0.05);
  });

  it('a take of what tables order anyway displaces their margin, and only the difference is new', async () => {
    const { rows } = await db.query<{ cm: string; item: string; two: string; cart: string; none: string; unrecorded: string }>(
      `SELECT (SELECT avg_cm FROM public.reco_attach_rates r JOIN public.venues v ON v.id = r.venue_id
                WHERE r.daypart = 'morning' AND r.grp = 'hot_drink' ORDER BY v.created_at LIMIT 1) AS cm,
              public.reco_displaced_cm(v.id, 'morning', 'hot_drink', 'item') AS item,
              public.reco_displaced_cm(v.id, 'morning', 'hot_drink', 'item', 2) AS two,
              public.reco_displaced_cm(v.id, 'morning', 'hot_drink', 'cart') AS cart,
              public.reco_displaced_cm(v.id, 'morning', 'sweet', 'item') AS none,
              public.reco_displaced_cm(v.id, 'afternoon', 'hot_drink', 'item') AS unrecorded
         FROM public.venues v ORDER BY v.created_at LIMIT 1`);
    const r = rows[0];
    // 48 of 60 morning tables order a hot coffee anyway: most takes would swap one coffee for another.
    expect(Number(r.cm)).toBeGreaterThan(1);
    expect(Number(r.item)).toBeGreaterThan(0.5 * Number(r.cm));
    expect(Number(r.item)).toBeLessThan(Number(r.cm));
    // One for each of two: only the first portion displaces anything.
    expect(Number(r.two)).toBeCloseTo(Number(r.item) / 2, 3);
    // The cart is still being built: halfway between "at the visit" and "later".
    expect(Number(r.cart)).toBeLessThan(Number(r.item));
    // Nobody orders dessert with breakfast: the all-day rate shows through (shrunk), far below coffee's.
    // No visits at that daypart: no record, 0.
    expect(Number(r.none)).toBeLessThan(0.6 * Number(r.item));
    expect(Number(r.unrecorded)).toBe(0);
  });

  it('the dish page drops filler that tables order anyway, except on one view in seven', async () => {
    // "Americano" completes a breakfast with no drink in it (basket completion,
    // no pairing behind it); 4 in 5 morning tables order a hot coffee anyway.
    // A small menu (rolled back) so the ranker's own list shows exactly what the rule lets in.
    const list = async (session: string) => {
      await db.exec('BEGIN');
      try {
        const keep = ['Avocado on Toast', 'Americano', 'Fresh Orange Juice'].map(id);
        await db.query(`UPDATE public.menu_items SET is_available = false WHERE id <> ALL($1::uuid[])`, [keep]);
        await db.query(`SELECT set_config('lasoul.reco_now', '2026-10-21 09:30 Europe/Sarajevo', true)`);
        const { rows } = await db.query<{ name: string }>(
          `SELECT btrim(name) AS name FROM public.reco_rank_scored($1::uuid[], 'item', 'en', 24, $2::uuid)`,
          [[id('Avocado on Toast')], session]);
        return rows.map((r) => r.name);
      } finally {
        await db.exec('ROLLBACK');
      }
    };
    expect(await list(await sessionFor(false))).toEqual(['Fresh Orange Juice']);
    expect(await list(await sessionFor(true))).toContain('Americano');
  });

  it('a breakfast dish page no longer leads with the coffee its tables order anyway', async () => {
    const page = await ask(['Avocado on Toast'], '09:30', 'item', [], { session: await sessionFor(false), limit: 8 });
    expect(page[0]).not.toBe('Cappuccino');
    // Ranked, not removed: the pairing is the owner's and is not Weak.
    expect(page).toContain('Cappuccino');
  });

  it('a house pairing never taken in 50 sightings is Weak and gives way; one taken stays', async () => {
    await actAs(db, OWNER);
    const { rows } = await db.query<{ source_name: string; recommended_name: string; status: string }>(
      `SELECT source_name, recommended_name, status FROM public.suggestion_performance(200)
        WHERE placement = 'cart' ORDER BY recommended_name`).finally(() => actAs(db, null));
    expect(rows.find((r) => r.recommended_name === 'Butter Croissant')?.status).toBe('weak');
    expect(rows.find((r) => r.recommended_name === 'Regular Fries')?.status).not.toBe('weak');
    // Its house priority (80, the strongest coffee pairing) now counts a
    // quarter: the same ranking with the test switched off scores it higher.
    // Weak gives way, it does not hide: alone it would still be offered.
    const score = async (weakOff: boolean) => {
      await db.exec('BEGIN');
      try {
        if (weakOff) {
          await db.exec(`CREATE OR REPLACE FUNCTION public.reco_pair_demoted(_accepted int, _shown int, _dish_accepted int, _dish_shown int)
                         RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT false $$`);
        }
        await db.query(`SELECT set_config('lasoul.reco_now', '2026-10-21 16:30 Europe/Sarajevo', true)`);
        const { rows: r } = await db.query<{ name: string; score: string }>(
          `SELECT btrim(name) AS name, score FROM public.reco_rank_scored($1::uuid[], 'cart', 'en', 8, NULL)`, [[id('Cortado')]]);
        return Number(r.find((x) => x.name === 'Butter Croissant')?.score);
      } finally {
        await db.exec('ROLLBACK');
      }
    };
    const [weak, notWeak] = [await score(false), await score(true)];
    expect(weak).toBeLessThan(notWeak - 0.03);
    expect((await ask(['La Soul Burger'], '13:00')).slice(0, 2)).toContain('Regular Fries');
  });

  it('after the meal, the house default no longer leads; what evening tables choose does', async () => {
    const after = await ask(['La Soul Burger', 'Coca-Cola'], '20:45', 'after_meal');
    expect(after.length).toBeGreaterThan(0);
    expect(after[0]).not.toBe('Tiramisu with Espresso Coffee Shot');
    expect(['Lava Cake', 'Malt Brownie with Ice Cream']).toContain(after[0]);
  });

  it('guardrails hold', async () => {
    for (const [cart, at] of CARTS) {
      const got = await ask(cart, at);
      for (const dish of cart) expect(got, `${cart.join('+')}`).not.toContain(dish);
    }
    const { rows } = await db.query<{ name: string }>(
      `SELECT btrim(name) AS name FROM public.menu_items WHERE 'milk' = ANY(allergens)`);
    const milk = new Set(rows.map((r) => r.name));
    for (const placement of ['cart', 'item']) {
      for (const dish of await ask(['Lava Cake'], '16:30', placement, ['milk'])) expect(milk.has(dish), dish).toBe(false);
    }
  });
});
