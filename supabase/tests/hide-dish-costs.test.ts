/**
 * @vitest-environment node
 *
 * Guests cannot read what a dish costs (20261202100000_hide_dish_costs.sql).
 *
 * Built as production stood before the file: every earlier migration, and
 * the table grants Supabase gave its API roles at the time (SELECT on the
 * whole menu to `anon`), which is the leak. Then the file, twice. Checked:
 *
 *   - before it, a guest could read `food_cost` and `margin_score`;
 *   - after it, a guest cannot, by any route PostgREST offers: naming the
 *     column, `*`, the whole row (what `select=*` and an embedded
 *     `menu_items(*)` compile to), or a function a guest may call;
 *   - a guest still reads every other column, browses the menu, searches,
 *     gets suggestions and substitutes, places an order and reads the tab;
 *   - an admin still reads and edits costs, and the menu-engineering margins
 *     (which use them, as the owner) still come out;
 *   - every column of `menu_items` is on one side or the other, and the guest
 *     side here, in the migration and in src/lib/guest-menu-columns.ts agree:
 *     a column a later migration adds fails this test until it is placed;
 *   - such a column, ungranted, never breaks the guest menu.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- plain JS harness, no types needed
import { actAs, createTestDatabase } from '../../scripts/db-harness.mjs';
import { GUEST_MENU_ITEM_COLUMNS, PRIVATE_MENU_ITEM_COLUMNS } from '../../src/lib/guest-menu-columns';

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[]; affectedRows?: number }>;
  exec: (sql: string) => Promise<unknown>;
  close: () => Promise<void>;
};

const FILE = '20261202100000_hide_dish_costs.sql';
const MIGRATION = readFileSync(path.join(__dirname, '..', 'migrations', FILE), 'utf8');
const GUEST_COLUMNS = GUEST_MENU_ITEM_COLUMNS.split(',').map((c) => c.trim());
const PRIVATE: readonly string[] = PRIVATE_MENU_ITEM_COLUMNS;

const L = 'a5000000-0000-4000-8000-000000000001'; // La Soul
const ADMIN_L = '10000000-0000-0000-0000-0000000000c1';
const WAITER_L = '10000000-0000-0000-0000-0000000000c2';
const FOOD = 'c0000000-0000-0000-0000-0000000000ca';
const BURGERS = 'd0000000-0000-0000-0000-0000000000ca';
const BURGER = 'e0000000-0000-0000-0000-0000000000ca';
const FRIES = 'e0000000-0000-0000-0000-0000000000cb';
const TABLE = '30000000-0000-0000-0000-0000000000ca';
const SESSION = '40000000-0000-0000-0000-0000000000ca';
const TOKEN = 'tok-costs';

let db: Db;

/** Run as a guest (no sign-in), under the access rules, rolled back. */
async function asGuest<T>(run: () => Promise<T>): Promise<T> {
  await db.exec('BEGIN');
  await db.exec('SET LOCAL ROLE anon');
  try { return await run(); } finally { await db.exec('ROLLBACK'); }
}

/** Run as a signed-in user, under the access rules, rolled back. */
async function asUser<T>(user: string, run: () => Promise<T>): Promise<T> {
  await actAs(db, user);
  await db.exec('BEGIN');
  await db.exec('SET LOCAL ROLE authenticated');
  try { return await run(); } finally { await db.exec('ROLLBACK'); await actAs(db, null); }
}

const refusal = /permission denied/;
const costWords = /food_cost|margin_score/;

beforeAll(async () => {
  db = (await createTestDatabase({ quiet: true, until: FILE.slice(0, 14) })) as unknown as Db;
  await db.exec(`
    -- What Supabase granted its API roles on these tables; the access rules decide the rest.
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;

    INSERT INTO auth.users(id) VALUES ('${ADMIN_L}'), ('${WAITER_L}');
    INSERT INTO public.user_roles(user_id, role, venue_id) VALUES ('${ADMIN_L}', 'admin', '${L}'), ('${WAITER_L}', 'staff', '${L}');
    UPDATE public.restaurant_settings SET ordering_enabled = true, online_card_enabled = false, menu_only = false,
                                          recommendations_enabled = true, reco_holdout_pct = 0;
    INSERT INTO public.categories(id, name, sort_order, venue_id) VALUES ('${FOOD}', 'Cost test food', 90, '${L}');
    INSERT INTO public.subcategories(id, category_id, name, sort_order) VALUES ('${BURGERS}', '${FOOD}', 'Cost test burgers', 1);
    -- On the menu for a year, so menu engineering counts every day of its window.
    INSERT INTO public.menu_items(id, subcategory_id, name, price, is_available, station, food_cost, margin_score, created_at) VALUES
      ('${BURGER}', '${BURGERS}', 'Cost Test Burger', 16.50, true, 'kitchen', 5.25, 68, now() - interval '400 days'),
      ('${FRIES}', '${BURGERS}', 'Cost Test Fries', 6.00, true, 'kitchen', 1.10, 82, now() - interval '400 days');
    INSERT INTO public.tables(id, table_number, venue_id) VALUES ('${TABLE}', 77, '${L}');
    INSERT INTO public.table_sessions(id, table_id, token, is_active, guest_name, last_heartbeat_at)
      VALUES ('${SESSION}', '${TABLE}', '${TOKEN}', true, 'Amina', now());
  `);
  // The guest's phone names the restaurant it shows (x-venue), as the app does.
  await db.query(`SELECT set_config('request.headers', $1, false)`, [JSON.stringify({ 'x-venue': 'lasoul' })]);
  await actAs(db, null);
}, 240_000);
afterAll(async () => { await db?.close(); });

describe('before the migration', () => {
  it('a guest could read what a dish costs', async () => {
    const rows = await asGuest(async () => (await db.query<{ food_cost: string; margin_score: number }>(
      `SELECT food_cost, margin_score FROM public.menu_items WHERE id = $1`, [BURGER])).rows);
    expect(rows).toEqual([{ food_cost: '5.25', margin_score: 68 }]);
  });
});

describe('after the migration', () => {
  beforeAll(async () => {
    await db.exec(MIGRATION);
    await db.exec(MIGRATION); // twice: safe to run again
  });

  it('changes no row', async () => {
    const { rows } = await db.query<{ food_cost: string; margin_score: number }>(
      `SELECT food_cost, margin_score FROM public.menu_items WHERE id IN ($1, $2) ORDER BY price DESC`, [BURGER, FRIES]);
    expect(rows).toEqual([{ food_cost: '5.25', margin_score: 68 }, { food_cost: '1.10', margin_score: 82 }]);
  });

  describe('a guest', () => {
    for (const column of PRIVATE) {
      it(`cannot read ${column} by name`, async () => {
        await expect(asGuest(() => db.query(`SELECT ${column} FROM public.menu_items`))).rejects.toThrow(refusal);
      });
      it(`cannot filter or sort on ${column}`, async () => {
        await expect(asGuest(() => db.query(`SELECT id FROM public.menu_items WHERE ${column} IS NOT NULL`))).rejects.toThrow(refusal);
        await expect(asGuest(() => db.query(`SELECT id FROM public.menu_items ORDER BY ${column}`))).rejects.toThrow(refusal);
      });
    }

    it('cannot read * (what select=* asks)', async () => {
      await expect(asGuest(() => db.query(`SELECT * FROM public.menu_items`))).rejects.toThrow(refusal);
    });

    it('cannot read the whole row (what an embedded menu_items(*) compiles to)', async () => {
      await expect(asGuest(() => db.query(`SELECT row_to_json(m) FROM public.menu_items m`))).rejects.toThrow(refusal);
      await expect(asGuest(() => db.query(`SELECT to_jsonb(m) FROM public.menu_items m`))).rejects.toThrow(refusal);
      await expect(asGuest(() => db.query(
        `SELECT oi.id, (SELECT json_agg(m.*) FROM public.menu_items m WHERE m.id = oi.menu_item_id) FROM public.order_items oi`,
      ))).rejects.toThrow(refusal);
    });

    it('still reads every other column, and the same dishes', async () => {
      const rows = await asGuest(async () => (await db.query<Record<string, unknown>>(
        `SELECT ${GUEST_MENU_ITEM_COLUMNS} FROM public.menu_items WHERE subcategory_id = $1 ORDER BY sort_order, name`, [BURGERS])).rows);
      expect(rows.map((r) => r.name)).toEqual(['Cost Test Burger', 'Cost Test Fries']);
      expect(Object.keys(rows[0]).sort()).toEqual([...GUEST_COLUMNS].sort());
    });

    it('still reads the dish with its section, as the dish link and the website do', async () => {
      const rows = await asGuest(async () => (await db.query<{ name: string; section: string }>(
        `SELECT m.name, s.name AS section FROM public.menu_items m JOIN public.subcategories s ON s.id = m.subcategory_id WHERE m.id = $1`,
        [BURGER])).rows);
      expect(rows).toEqual([{ name: 'Cost Test Burger', section: 'Cost test burgers' }]);
    });

    it('searches, gets combos and substitutes, with no cost in any answer', async () => {
      const answers = await asGuest(async () => [
        (await db.query(`SELECT * FROM public.guest_search_menu('Cost Test', 10)`)).rows,
        (await db.query(`SELECT public.guest_get_combos() AS r`)).rows,
        (await db.query(`SELECT * FROM public.guest_get_substitutes($1, 4)`, [BURGER])).rows,
      ]);
      expect(answers[0].map((r) => (r as { name: string }).name)).toContain('Cost Test Burger');
      expect(JSON.stringify(answers)).not.toMatch(costWords);
    });

    it('gets suggestions, orders, and reads the tab, with no cost in any answer', async () => {
      const answers = await asGuest(async () => {
        const suggestions = (await db.query(
          `SELECT * FROM public.guest_get_recommendations($1, $2, $3::uuid[], 'cart', 'en', 4, '{}'::text[], '{}'::text[], '{}'::uuid[], NULL)`,
          [SESSION, TOKEN, [BURGER]])).rows;
        const placed = (await db.query<{ r: { order_id?: string } }>(
          `SELECT public.guest_place_order($1, $2, 'Amina', 'cash', $3::jsonb, 0) AS r`,
          [SESSION, TOKEN, JSON.stringify([{ menu_item_id: BURGER, quantity: 1 }, { menu_item_id: FRIES, quantity: 2 }])])).rows[0].r;
        const tab = (await db.query(`SELECT public.guest_get_tab($1, $2) AS r`, [SESSION, TOKEN])).rows;
        return { suggestions, placed, tab };
      });
      expect(answers.placed.order_id).toBeTruthy();
      expect(JSON.stringify(answers.tab)).toContain('Cost Test Fries');
      expect(JSON.stringify(answers)).not.toMatch(costWords);
    });

    it('can call no function that returns a menu row or a cost', async () => {
      const { rows } = await db.query<{ fn: string }>(`
        SELECT p.oid::regprocedure::text AS fn
          FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace
           AND has_function_privilege('anon', p.oid, 'EXECUTE')
           AND (p.prorettype = 'public.menu_items'::regtype
                OR pg_get_function_result(p.oid) ~* '(food_cost|margin_score|\\mmenu_items\\M)')
         ORDER BY 1`);
      expect(rows).toEqual([]);
    });

    /*
     * A function a guest may call that mentions a cost must use it only
     * inside (to rank, as the owner) and never return it. Each one here was
     * read; a new one fails until someone reads it and adds it with a reason.
     */
    it('reaches costs only through functions that were read and return none', async () => {
      const reviewed: Record<string, string> = {
        'guest_get_substitutes(uuid,integer)': 'margin_score only orders the substitutes; returns id, names, price, image, tags, reason',
      };
      const { rows } = await db.query<{ fn: string }>(`
        SELECT p.oid::regprocedure::text AS fn
          FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace
           AND has_function_privilege('anon', p.oid, 'EXECUTE')
           AND p.prosrc ~* '(food_cost|margin_score)'
         ORDER BY 1`);
      expect(rows.map((r) => r.fn)).toEqual(Object.keys(reviewed).sort());
    });
  });

  describe('staff and admins', () => {
    it('an admin reads and edits a cost', async () => {
      const after = await asUser(ADMIN_L, async () => {
        const before = (await db.query<{ food_cost: string }>(`SELECT food_cost FROM public.menu_items WHERE id = $1`, [BURGER])).rows;
        expect(before).toEqual([{ food_cost: '5.25' }]);
        const { affectedRows } = await db.query(`UPDATE public.menu_items SET food_cost = 5.40 WHERE id = $1`, [BURGER]);
        expect(affectedRows).toBe(1);
        const { rows } = await db.query<Record<string, unknown>>(`SELECT * FROM public.menu_items WHERE id = $1`, [BURGER]);
        return rows[0];
      });
      expect(after.food_cost).toBe('5.40');
      expect(after.margin_score).toBe(68);
    });

    it('menu engineering still works out margins from the costs', async () => {
      // Burgers served two days ago (a complete trading day), written as the
      // test harness writes history, so the dish has sales to place it.
      await db.exec(`ALTER TABLE public.orders DISABLE TRIGGER trg_enforce_order_limits`);
      await db.exec(`
        WITH o AS (
          INSERT INTO public.orders(table_session_id, total, status, payment_status, payment_method,
                                    released_to_kitchen_at, paid_at, created_at)
          VALUES ('${SESSION}', 33, 'served', 'paid', 'cash', now() - interval '2 days', now() - interval '2 days', now() - interval '2 days')
          RETURNING id)
        INSERT INTO public.order_items(order_id, menu_item_id, quantity, unit_price, status)
        SELECT o.id, '${BURGER}', 2, 16.50, 'served' FROM o;
      `);
      await db.exec(`ALTER TABLE public.orders ENABLE TRIGGER trg_enforce_order_limits`);
      const rows = await asUser(ADMIN_L, async () => (await db.query<{ item_id: string; unit_cost: string; cost_estimated: boolean }>(
        `SELECT * FROM public.menu_engineering(28)`)).rows);
      const burger = rows.find((r) => r.item_id === BURGER);
      expect(burger).toBeTruthy();
      expect(Number(burger!.unit_cost)).toBeCloseTo(5.25, 2);
      expect(burger!.cost_estimated).toBe(false);
    });

    it('a waiter still reads the menu whole, as the staff screens do', async () => {
      const rows = await asUser(WAITER_L, async () => (await db.query<{ name: string }>(
        `SELECT * FROM public.menu_items WHERE id = $1`, [BURGER])).rows);
      expect(rows.map((r) => r.name)).toEqual(['Cost Test Burger']);
    });
  });

  describe('every column has a side', () => {
    it('each column of menu_items is either a guest column or a private one', async () => {
      const { rows } = await db.query<{ name: string }>(`
        SELECT attname AS name FROM pg_attribute
         WHERE attrelid = 'public.menu_items'::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum`);
      const unplaced = rows.map((r) => r.name).filter((c) => !GUEST_COLUMNS.includes(c) && !PRIVATE.includes(c));
      // A new column? Grant it to anon in its migration and add it to
      // GUEST_MENU_ITEM_COLUMNS, or add it to PRIVATE_MENU_ITEM_COLUMNS.
      expect(unplaced).toEqual([]);
      expect(GUEST_COLUMNS.filter((c) => !rows.some((r) => r.name === c))).toEqual([]);
    });

    it('the database grants guests exactly the guest columns', async () => {
      const { rows } = await db.query<{ name: string; guest: boolean }>(`
        SELECT attname AS name, has_column_privilege('anon', 'public.menu_items'::regclass, attname, 'SELECT') AS guest
          FROM pg_attribute
         WHERE attrelid = 'public.menu_items'::regclass AND attnum > 0 AND NOT attisdropped`);
      expect(rows.filter((r) => r.guest).map((r) => r.name).sort()).toEqual([...GUEST_COLUMNS].sort());
      expect(rows.filter((r) => !r.guest).map((r) => r.name).sort()).toEqual([...PRIVATE].sort());
      const table = await db.query<{ t: boolean }>(`SELECT has_table_privilege('anon', 'public.menu_items', 'SELECT') AS t`);
      expect(table.rows[0].t).toBe(false);
    });

    it('the migration grants the same list as the app asks for', () => {
      const list = /GRANT SELECT \(([^)]*)\) ON public\.menu_items TO anon/.exec(MIGRATION)?.[1] ?? '';
      expect(list.split(',').map((c) => c.trim()).filter(Boolean).sort()).toEqual([...GUEST_COLUMNS].sort());
    });

    it('a column added later, not granted, hides from guests and breaks nothing', async () => {
      await db.exec('BEGIN');
      try {
        await db.exec(`ALTER TABLE public.menu_items ADD COLUMN supplier_price numeric`);
        await db.exec('SET LOCAL ROLE anon');
        const { rows } = await db.query<{ name: string }>(
          `SELECT ${GUEST_MENU_ITEM_COLUMNS} FROM public.menu_items WHERE id = $1`, [BURGER]);
        expect(rows.map((r) => r.name)).toEqual(['Cost Test Burger']);
        await db.exec('SAVEPOINT hidden');
        await expect(db.query(`SELECT supplier_price FROM public.menu_items`)).rejects.toThrow(refusal);
        await db.exec('ROLLBACK TO SAVEPOINT hidden');
      } finally {
        await db.exec('ROLLBACK');
      }
    });
  });
});
