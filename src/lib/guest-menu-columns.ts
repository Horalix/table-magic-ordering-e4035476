/**
 * The columns of `menu_items` a guest may read, and the ones a guest may not.
 *
 * Guests (the `anon` API role: menu, TV board, public website, build-time SEO)
 * hold SELECT on these columns only
 * (supabase/migrations/20261202100000_hide_dish_costs.sql). A guest request
 * for `*` is refused with 42501, so every read a guest can make names its
 * columns with this list. Signed-in staff and admins read the whole table.
 *
 * Adding a column to `menu_items`: decide which side it is on. If guests
 * should see it, grant it to `anon` in the same migration and add it here;
 * if not, add it to PRIVATE_MENU_ITEM_COLUMNS.
 * supabase/tests/hide-dish-costs.test.ts fails until every column is in one
 * of the two lists and the list here matches what the database grants.
 */

/** What a dish costs the restaurant: never sent to a guest. */
export const PRIVATE_MENU_ITEM_COLUMNS = ['food_cost', 'margin_score'] as const;

/** One literal, so supabase-js can type the rows it returns. */
export const GUEST_MENU_ITEM_COLUMNS = 'id, subcategory_id, venue_id, name, name_bs, name_ar, description, description_bs, description_ar, price, image_url, is_available, sort_order, dietary_tags, merchandising_tags, allergens, portion_note, prep_minutes, available_from, available_to, station, meal_role, sale_kind, sale_value, sale_starts_at, sale_ends_at, sale_label, new_until, featured_rank, featured_note, featured_note_bs, featured_note_ar, deleted_at, deleted_by, available_before_delete, created_at, updated_at';

export type PrivateMenuItemColumn = (typeof PRIVATE_MENU_ITEM_COLUMNS)[number];
