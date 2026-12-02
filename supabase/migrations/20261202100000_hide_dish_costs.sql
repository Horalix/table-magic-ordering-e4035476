-- Guests can no longer read what a dish costs to make.
--
-- `menu_items` has been readable by anyone since the first schema
-- ("Anyone can view available menu items", USING (true)), and the API role
-- guests use, `anon`, held SELECT on the whole table. So every phone could ask
-- for `food_cost` (what the ingredients of one portion cost) and
-- `margin_score` (the suggestion engine's margin weight), and the guest pages,
-- which asked for `*`, received both on every menu load. The owner is about
-- to type real ingredient costs into Menu intelligence, whose screen says
-- guests never see them; this makes that true.
--
-- How: column privileges. `anon` loses SELECT on the table and gets it back
-- on every column except the two costs. The row policy is unchanged, so a
-- guest sees exactly the dishes it saw before, with every column it saw
-- before, less those two.
--
--   * Signed-in staff and admins (`authenticated`) keep SELECT on the whole
--     table: admin screens read and edit costs as before.
--   * The suggestion engine, menu engineering and every guest function that
--     uses costs run SECURITY DEFINER and read the table as its owner; none of
--     them returns either column to a guest (supabase/tests/hide-dish-costs.test.ts).
--   * A request for `*` as a guest now fails with 42501 instead of leaking, so
--     every guest read names its columns (src/lib/guest-menu-columns.ts).
--   * A column a later migration adds is NOT readable by guests until that
--     migration grants it: invisible, never leaked, and the guest menu keeps
--     working because it names its columns. The test above fails until the new
--     column is either granted here-style or listed as private.
--
-- Changes no row. Safe to run again: the REVOKE also clears the column grants
-- it is about to restate.

REVOKE SELECT ON public.menu_items FROM anon;
-- A grant to PUBLIC would hand guests the whole table again; Supabase makes
-- none, and the signed-in and server roles hold their own (restated, a no-op).
REVOKE SELECT ON public.menu_items FROM PUBLIC;
GRANT SELECT ON public.menu_items TO authenticated, service_role;

GRANT SELECT (
  id, subcategory_id, venue_id,
  name, name_bs, name_ar,
  description, description_bs, description_ar,
  price, image_url, is_available, sort_order,
  dietary_tags, merchandising_tags, allergens, portion_note,
  prep_minutes, available_from, available_to, station, meal_role,
  sale_kind, sale_value, sale_starts_at, sale_ends_at, sale_label,
  new_until, featured_rank, featured_note, featured_note_bs, featured_note_ar,
  deleted_at, deleted_by, available_before_delete,
  created_at, updated_at
) ON public.menu_items TO anon;
