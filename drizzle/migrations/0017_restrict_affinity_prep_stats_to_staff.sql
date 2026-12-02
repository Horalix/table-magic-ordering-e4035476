DROP POLICY IF EXISTS "Anyone reads prep stats" ON public.menu_item_prep_stats;
DROP POLICY IF EXISTS "Anyone reads session affinity" ON public.session_item_affinity;
REVOKE SELECT ON public.menu_item_prep_stats FROM anon;
REVOKE SELECT ON public.session_item_affinity FROM anon;
CREATE POLICY "Staff read prep stats" ON public.menu_item_prep_stats FOR SELECT TO authenticated
USING (menu_item_id IN (SELECT mi.id FROM public.menu_items mi WHERE public.can_staff(mi.venue_id)));
CREATE POLICY "Staff read session affinity" ON public.session_item_affinity FOR SELECT TO authenticated
USING (item_a IN (SELECT mi.id FROM public.menu_items mi WHERE public.can_staff(mi.venue_id)));