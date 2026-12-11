/**
 * A whole category off the menu (Admin → Menu, the switch on a category).
 *
 * Turning a category off takes every one of its dishes off at once: the same
 * `is_available = false` the dish switch writes, so ordering, search, the TV
 * board and suggestions already treat each dish as unavailable, and the
 * kitchen and waiters see "sold out" as they always have. No database change.
 *
 * Guests then stop seeing the category itself: a category that has dishes
 * and none of them on offer is left out of the menu's list of categories and
 * its tabs. A single sold-out dish, or a whole sold-out section, is still
 * shown greyed (src/pages/CategoryPage.tsx says why); only a category with
 * nothing at all to order disappears, because a page of "Sold out" is the
 * same as no page, with a wasted tap.
 */

export interface DishOnOffer {
  subcategory_id: string;
  is_available: boolean | null;
}

export interface SectionOf {
  id: string;
  category_id: string;
}

/** The categories that have dishes and not one of them on offer. */
export function categoriesOff(sections: readonly SectionOf[], dishes: readonly DishOnOffer[]): Set<string> {
  const categoryOf = new Map(sections.map((s) => [s.id, s.category_id]));
  const counts = new Map<string, { all: number; on: number }>();
  for (const dish of dishes) {
    const category = categoryOf.get(dish.subcategory_id);
    if (!category) continue;
    const c = counts.get(category) ?? { all: 0, on: 0 };
    c.all += 1;
    if (dish.is_available !== false) c.on += 1;
    counts.set(category, c);
  }
  const off = new Set<string>();
  for (const [category, c] of counts) if (c.all > 0 && c.on === 0) off.add(category);
  return off;
}

/** The categories a guest is shown: every one but those that are off, in the same order. */
export function categoriesOnMenu<C extends { id: string }>(categories: readonly C[], off: ReadonlySet<string>): C[] {
  return off.size === 0 ? [...categories] : categories.filter((c) => !off.has(c.id));
}

/** What the category's switch shows in the admin: on while any dish is on offer; a category with no dishes is neither. */
export type CategoryState = 'on' | 'off' | 'empty';

export function categoryState(dishes: readonly { is_available: boolean | null }[]): CategoryState {
  if (dishes.length === 0) return 'empty';
  return dishes.some((d) => d.is_available !== false) ? 'on' : 'off';
}

/**
 * What one tap on the switch writes: off takes off the dishes still on offer;
 * on puts every dish back. Each change is listed with the state it replaces,
 * so Undo can put back exactly what was there, dish by dish.
 */
export function categoryFlip<D extends { id: string; is_available: boolean | null }>(
  dishes: readonly D[],
): { next: boolean; changes: { id: string; was: boolean }[] } {
  const next = categoryState(dishes) !== 'on';
  const changes = dishes
    .filter((d) => (d.is_available !== false) !== next)
    .map((d) => ({ id: d.id, was: d.is_available !== false }));
  return { next, changes };
}
