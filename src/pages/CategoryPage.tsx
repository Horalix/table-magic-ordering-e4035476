import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useDeferredValue, useCallback, createContext, useContext } from 'react';
import { motion, AnimatePresence, MotionConfig, useReducedMotion } from 'framer-motion';
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { ArrowLeft, Plus, Minus, Search, X, Star, LayoutGrid, List, SlidersHorizontal, RefreshCw } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { track } from '@/lib/analytics';
import { haptic } from '@/lib/haptics';
import { emitAdd } from '@/lib/cart-fx';
import RollingNumber from '@/components/guest/RollingNumber';
import NotFound from './NotFound';
import { useItemImpression } from '@/lib/impressions';
import { supabase } from '@/integrations/supabase/client';
import { useCartStore } from '@/lib/cart-store';
import { Skeleton } from '@/components/ui/skeleton';
import SmartImage from '@/components/ui/SmartImage';
import CartBar from '@/components/guest/CartBar';
import MenuItemDetail from '@/components/guest/MenuItemDetail';
import LanguageSelector from '@/components/guest/LanguageSelector';
import { useT, useLanguageStore, getLocalizedName, getLocalizedDescription, useI18n } from '@/lib/i18n';
import { useSessionHeartbeat } from '@/hooks/useSessionHeartbeat';
import { duration, easeEnter, exitTransition, springPill, springSheet } from '@/lib/motion';
import { DIET_TAGS, DIET_BY_KEY, getItemTags, matchesDietFilter, useDietFilterStore } from '@/lib/dietary';
import { MERCH_LABELS, merchBadges, unorderableReason, windowLabel } from '@/lib/availability';
import { categoryPath, sectionSlug } from '@/lib/menu-sections';
import { categoriesOff, categoriesOnMenu } from '@/lib/category-switch';
import { PriceTag, SaleBadge, NewBadge, ComboBadge } from '@/components/guest/PriceTag';
import { useComboMap } from '@/lib/promotions-api';
import { menuCategoryPath, menuHome } from '@/lib/venues';
import { usePageMeta } from '@/lib/seo/page-meta';
import { dishMeta } from '@/lib/seo/static-pages';
import { siteT } from '@/lib/site-copy';
import {
  comboRegularPrice, comboUnitPrice, fixedChoices, isNew, missingSlots, nextPriceChange, rememberPrices, saleView, type ComboDef,
} from '@/lib/promotions';
import type { Database } from '@/integrations/supabase/types';
import { useVenue } from '@/hooks/useVenue';
import { useMenuOnly } from '@/hooks/useMenuOnly';
import { GUEST_MENU_ITEM_COLUMNS } from '@/lib/guest-menu-columns';
// Vera Italia's courses have long Italian names; the tabs use their short ones.
import { COURSES, VERA, courseTitle, dishMeta as veraDishMeta, pick } from '@/components/vera/copy';

type CategoryRow = Database['public']['Tables']['categories']['Row'];
type MenuItemRow = import('@/lib/promotions-api').MenuItemRow;
type SubcategoryRow = Database['public']['Tables']['subcategories']['Row'];

const categoryNameMap: Record<string, string> = {
  drinks: 'Drinks',
  food: 'Food',
  desserts: 'Desserts',
  dessert: 'Desserts',
};

/* The reads a category page needs. Named so the page can also warm the cache
   for the other categories, which is what makes switching between them with
   the header tabs instant instead of a loading screen. */
const fetchCategoriesList = async () => {
  const { data, error } = await supabase.from('categories').select('*').order('sort_order');
  if (error) throw error;
  return data;
};
// By name ("Food"), or by the slug in its address ("pizza-napoletana" for
// Vera Italia's "Pizza Napoletana"). The access rules return only the
// restaurant being browsed, so two restaurants may share a name. Null when
// there is none: a mistyped address is "not found", not "check your connection".
const fetchCategory = async (name: string) => {
  const data = await fetchCategoriesList();
  return data.find((c) => c.name === name) ?? data.find((c) => sectionSlug(c.name) === name) ?? null;
};
const fetchAllSections = async () => {
  const { data, error } = await supabase.from('subcategories').select('*').order('sort_order');
  if (error) throw error;
  return data;
};
const fetchAllDishThumbs = async () => {
  const { data, error } = await supabase.from('menu_items').select('id, subcategory_id, image_url, is_available, sort_order').order('sort_order');
  if (error) throw error;
  return data;
};
const fetchSubcategories = async (categoryId: string) => {
  const { data, error } = await supabase.from('subcategories').select('*').eq('category_id', categoryId).order('sort_order');
  if (error) throw error;
  return data;
};
// Everything, including what is currently off.
//
// The hard `is_available = true` filter made 86'd items VANISH, while
// MenuSearch deliberately showed them — so the two surfaces disagreed,
// and a guest who came for one dish concluded the restaurant had stopped
// making it. Showing it greyed out answers the question instead.
const fetchCategoryItems = async (subIds: string[]) => {
  const { data, error } = await supabase.from('menu_items').select(GUEST_MENU_ITEM_COLUMNS).in('subcategory_id', subIds).order('sort_order');
  if (error) throw error;
  // Whatever adds one of these to the order adds it at this price.
  rememberPrices(data);
  return data;
};

/**
 * Drinks · Food · Desserts, one tap apart. Going from drinks to food used to
 * mean back to the home screen, find the card, tap it: three steps for the
 * most common move on a menu. The active tab is the page's heading.
 */
const CategoryTabs = ({ categories, current, locale, label, onSelect, printed = false }: {
  categories: CategoryRow[];
  current: string;
  locale: Parameters<typeof getLocalizedName>[1];
  label: string;
  onSelect: (category: CategoryRow) => void;
  /** Vera Italia: the courses as words on a printed menu, the current one underlined. */
  printed?: boolean;
}) => (
  <nav aria-label={label} className="flex-1 min-w-0">
    {/* On a narrow phone the four course names are set a size smaller, and the
        row scrolls rather than running under the search button beside it. */}
    {printed ? (
      <div className="flex items-center justify-between gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {categories.map((c) => {
          const active = c.name === current;
          return (
            <button
              key={c.id}
              onClick={() => { if (!active) onSelect(c); }}
              aria-current={active ? 'page' : undefined}
              className={`relative shrink-0 h-11 px-1 font-serif text-[15.5px] max-[379px]:text-[14px] transition-colors ${active ? 'text-foreground italic' : 'text-muted-foreground hover:text-foreground'}`}
            >
              <span className="block truncate">{COURSES[c.name] ? pick(COURSES[c.name].short, locale) : getLocalizedName(c, locale)}</span>
              {active && <motion.span layoutId="category-tab-line" transition={springPill} className="absolute inset-x-1 bottom-1.5 h-px bg-foreground" />}
            </button>
          );
        })}
      </div>
    ) : (
    /* Up to four categories share the width equally. More than that cannot
        be read at a fifth of a phone's width each ("B…", "S…"), so they keep
        their own width and the row scrolls, with the open one brought into view. */
    <div
      className={`gap-0.5 p-1 rounded-full bg-muted/70 ${categories.length > 4 ? 'flex overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,transparent,#000_18px,#000_calc(100%-18px),transparent)]' : 'grid'}`}
      style={categories.length > 4 ? undefined : { gridTemplateColumns: `repeat(${categories.length}, minmax(0, 1fr))` }}
    >
      {categories.map((c) => {
        const active = c.name === current;
        return (
          <button
            key={c.id}
            ref={active && categories.length > 4 ? (el) => el?.scrollIntoView({ block: 'nearest', inline: 'center' }) : undefined}
            onClick={() => { if (!active) onSelect(c); }}
            aria-current={active ? 'page' : undefined}
            className={`relative h-11 rounded-full text-[13px] font-sans font-semibold transition-colors tap-sm ${categories.length > 4 ? 'shrink-0 px-3.5 whitespace-nowrap' : 'px-1.5'} ${active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
          >
            {active && <motion.span layoutId="category-tab" transition={springPill} className="absolute inset-0 rounded-full bg-card shadow-sm" />}
            <span className="relative z-10 block truncate">{getLocalizedName(c, locale)}</span>
          </button>
        );
      })}
    </div>
    )}
  </nav>
);

/**
 * A menu card that reports being looked at.
 *
 * Tapping anywhere on the card opens the dish; for keyboards and screen
 * readers the dish name itself is the button. The quantity controls are
 * siblings that stop the tap from also opening the sheet. The card used to be
 * a button with buttons inside, which is invalid HTML: screen readers read the
 * whole card, price and all, as the name of the + button.
 */
const ImpressionCard = ({
  itemId, children, className, onOpen,
}: { itemId: string; children: React.ReactNode; className?: string; onOpen: () => void }) => {
  const ref = useItemImpression(itemId);
  return (
    <div ref={ref as React.Ref<HTMLDivElement>} className={className} onClick={onOpen}>
      {children}
    </div>
  );
};

const stop = (e: React.SyntheticEvent) => e.stopPropagation();

/**
 * The photo of the dish being opened, and nothing else, takes part in the
 * shared photo-to-sheet transition.
 *
 * A layoutId on every row would put all of them in framer's layout tree and
 * cost measurements on every scroll-driven render. Instead the opened row
 * mounts a copy of its photo with the layoutId on top of the real one; the
 * sheet's photo (same layoutId) grows out of it, and shrinks back into it on
 * close. Context rather than props, so the memoised list never re-renders.
 *
 * `phase` 1 mounts the copy; 2, one frame later and in the same render that
 * mounts the sheet, re-renders it so framer measures it first.
 */
type Opening = { id: string; phase: 1 | 2 } | null;
const OpeningContext = createContext<Opening>(null);

const OpeningPhoto = ({ itemId, src, alt, sizes, shape = 'rounded-2xl' }: { itemId: string; src: string; alt: string; sizes: string; shape?: string }) => {
  const opening = useContext(OpeningContext);
  if (!opening || opening.id !== itemId) return null;
  return (
    <MotionConfig transition={springSheet}>
      <SmartImage
        src={src}
        id={itemId}
        layoutId={`item-img-${itemId}`}
        alt={alt}
        width={108}
        height={108}
        square
        sizes={sizes}
        data-phase={opening.phase}
        wrapperClassName={`absolute inset-0 w-full h-full ${shape} z-[1]`}
      />
    </MotionConfig>
  );
};

const CategoryPage = () => {
  const { type } = useParams<{ type: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  useSessionHeartbeat();
  const [searchParams] = useSearchParams();
  const [spySubId, setSpySubId] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<MenuItemRow | null>(null);
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [view, setView] = useState<'list' | 'grid'>(() => {
    try { return localStorage.getItem('lasoul-menu-view') === 'grid' ? 'grid' : 'list'; } catch { return 'list'; }
  });
  // Shared, so the cart can avoid suggesting around a filter set here.
  const activeDiets = useDietFilterStore((st) => st.activeDiets);
  const setActiveDiets = useDietFilterStore((st) => st.setActiveDiets);
  const pillRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const headerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  // While a tap-to-section scroll is in flight the spy would light up every
  // pill it passes on the way; it stays quiet until this time.
  const spyPausedUntil = useRef(0);
  const deepLinked = useRef(false);
  const deferredSearch = useDeferredValue(search);
  const { addItem, removeItem, updateQuantity, items: cartItems } = useCartStore();
  const storeSessionId = useCartStore((s) => s.sessionId);
  const storeSessionToken = useCartStore((s) => s.sessionToken);
  const storeTableNumber = useCartStore((s) => s.tableNumber);
  const t = useT();
  const { priceBare } = useI18n();
  const locale = useLanguageStore((s) => s.locale);
  const reducedMotion = useReducedMotion();
  const [opening, setOpening] = useState<Opening>(null);
  const openingTimer = useRef<ReturnType<typeof setTimeout>>();

  // The session lives in the store, not the URL — see the note in GuestMenu.
  const table = searchParams.get('table') ?? (storeTableNumber ? String(storeTableNumber) : null);
  const token = searchParams.get('token');
  // "Menu only" (Admin → Service): the menu and nothing else, seated or not.
  const menuOnly = useMenuOnly();
  const hasSession = !!(storeSessionId && storeSessionToken) && menuOnly !== true;
  const rtl = locale === 'ar';

  const categoryName = categoryNameMap[type || ''] || type;
  // Vera Italia's pages read like its printed menu: course names as words,
  // dishes as lines with a dotted leader to the price, and each dish's
  // overhead photograph square and whole, never cropped into a shape.
  const vera = useVenue().slug === 'veraitalia';
  const thumbShape = vera ? 'rounded-[3px]' : 'rounded-2xl';

  const { data: category, isError: categoryFailed, refetch: refetchCategory } = useQuery({
    queryKey: ['category', categoryName],
    queryFn: () => fetchCategory(categoryName as string),
    retry: 1,
  });

  const { data: subcategories = [], isPending: subsPending, isError: subsFailed } = useQuery({
    queryKey: ['subcategories', category?.id],
    queryFn: () => fetchSubcategories(category!.id),
    enabled: !!category?.id,
  });

  const subIds = subcategories.map((s) => s.id);

  // Every item in this category, once, sliced per section in memory.
  const { data: allItems = [], isLoading: allLoading, isPending: itemsPending, isError: itemsFailed, refetch: refetchItems } = useQuery({
    queryKey: ['menu_items_all', category?.id],
    queryFn: () => fetchCategoryItems(subIds),
    enabled: subIds.length > 0,
    staleTime: 5 * 60 * 1000,
  });
  /*
   * The sections, then their dishes: until both are in, the course is
   * loading, not empty. It used to say "No items available in this category
   * yet" while the sections loaded — seconds on a slow phone opening a dish
   * from Google — because the dishes' query had not started.
   */
  const dishesLoading = subsPending || (subIds.length > 0 && itemsPending);

  /*
   * "Popular": this restaurant's best sellers of the last 30 days. Twelve on
   * La Soul's long menu, three on Vera Italia's short one, where twelve would
   * star half the menu. On Vera Italia never an extra (chicken on the pasta is
   * popular because the pasta is), so a few more are asked for and passed over.
   */
  const popularLimit = vera ? 3 : 12;
  const { data: popular = [] } = useQuery({
    queryKey: ['popular-items', popularLimit],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_popular_items' as never, { _limit: vera ? popularLimit + 6 : popularLimit, _days: 30 } as never);
      if (error) return [] as { menu_item_id: string }[];
      const rows = (data ?? []) as { menu_item_id: string }[];
      if (!vera || rows.length === 0) return rows;
      const { data: roles } = await supabase.from('menu_items').select('id, meal_role').in('id', rows.map((r) => r.menu_item_id));
      const sides = new Set((roles ?? []).filter((r) => r.meal_role === 'side').map((r) => r.id));
      return rows.filter((r) => !sides.has(r.menu_item_id)).slice(0, popularLimit);
    },
    staleTime: 10 * 60 * 1000,
  });
  const popularIds = useMemo(() => new Set(popular.map((p) => p.menu_item_id)), [popular]);

  const queryClient = useQueryClient();
  const { data: allCategories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: fetchCategoriesList,
    staleTime: 10 * 60 * 1000,
  });
  // Every section and, lightly, every dish: which categories the restaurant has
  // turned off (src/lib/category-switch.ts). The same reads, under the same
  // keys, as the menu home's, so coming from there costs nothing.
  const { data: allSections = [] } = useQuery({
    queryKey: ['subcategories-all'],
    queryFn: fetchAllSections,
    staleTime: 5 * 60 * 1000,
  });
  const { data: allDishes = [] } = useQuery({
    queryKey: ['menu-section-thumbs'],
    queryFn: fetchAllDishThumbs,
    staleTime: 5 * 60 * 1000,
  });
  const offCategories = useMemo(() => categoriesOff(allSections, allDishes), [allSections, allDishes]);
  const categories = useMemo(() => categoriesOnMenu(allCategories, offCategories), [allCategories, offCategories]);

  // Once this category is on screen, quietly load the others, so a tab tap
  // switches without a loading state.
  useEffect(() => {
    if (allLoading || !category || categories.length === 0) return;
    let cancelled = false;
    const warm = async () => {
      for (const c of categories) {
        if (cancelled || c.id === category.id) continue;
        try {
          await queryClient.prefetchQuery({ queryKey: ['category', c.name], queryFn: () => fetchCategory(c.name), staleTime: 5 * 60 * 1000 });
          const subs = await queryClient.fetchQuery({ queryKey: ['subcategories', c.id], queryFn: () => fetchSubcategories(c.id), staleTime: 5 * 60 * 1000 });
          const ids = (subs ?? []).map((x) => x.id);
          if (ids.length) await queryClient.prefetchQuery({ queryKey: ['menu_items_all', c.id], queryFn: () => fetchCategoryItems(ids), staleTime: 5 * 60 * 1000 });
        } catch { /* best effort: the tab still works, it just loads */ }
      }
    };
    const timer = window.setTimeout(() => void warm(), 600);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [allLoading, category, categories, queryClient]);

  const comboMap = useComboMap();

  // The clock the prices on this page are read at. It moves exactly when a
  // sale on this page starts or ends, so a happy hour ending at 18:00 takes
  // its strikethrough with it without anyone reloading.
  const [priceNow, setPriceNow] = useState(() => Date.now());
  useEffect(() => {
    const next = nextPriceChange(allItems, Date.now());
    if (next === null) return;
    const timer = setTimeout(() => setPriceNow(Date.now()), Math.min(next - Date.now() + 250, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [allItems, priceNow]);
  // Defer the heavy re-layout when toggling list/grid so the tap stays snappy.
  const deferredView = useDeferredValue(view);

  const subNameById = useMemo(
    () => new Map(subcategories.map((s) => [s.id, getLocalizedName(s as SubcategoryRow, locale)])),
    [subcategories, locale],
  );

  const filterDiet = useCallback(
    // The same rule the suggestion engine applies, so a dish the menu hides is never suggested.
    (arr: MenuItemRow[]) => (activeDiets.length ? arr.filter((it) => matchesDietFilter(it, activeDiets)) : arr),
    [activeDiets],
  );
  // Active filters are always offered, even when this category has nothing
  // tagged with them: a filter set on another page that empties this one must
  // still be visible to be switched off.
  //
  // "Contains nuts" is a warning shown on the card, never a filter: as a chip
  // it showed an allergic guest ONLY the nut dishes.
  const presentTags = DIET_TAGS.filter((d) => (d.key !== 'contains_nuts' || activeDiets.includes(d.key))
    && (activeDiets.includes(d.key) || allItems.some((it) => getItemTags(it).includes(d.key))));
  const toggleDiet = (key: string) => setActiveDiets((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));

  const q = deferredSearch.trim().toLowerCase();
  const searching = q.length > 0;
  const searchResults = useMemo(() => {
    if (!searching) return [] as MenuItemRow[];
    const matched = allItems.filter((it) => [it.name, it.name_bs, it.name_ar, it.description, it.description_bs, it.description_ar]
      .filter((v): v is string => Boolean(v)).some((f) => f.toLowerCase().includes(q)));
    return filterDiet(matched);
  }, [searching, allItems, q, filterDiet]);

  // ---- effects ----
  useEffect(() => { try { localStorage.setItem('lasoul-menu-view', view); } catch { /* ignore */ } }, [view]);

  // Which page brought the guest here. Printed QR codes and the old site's
  // links land here directly, never passing the home screen, so the funnel's
  // first two steps are recorded here too or those visits start at step three.
  const sectionParam = searchParams.get('section');
  useEffect(() => {
    if (!category) return;
    const fromHome = (location.state as { from?: string } | null)?.from === 'home';
    track('category_viewed', {
      category: category.name,
      ...(sectionParam ? { section: sectionParam } : {}),
      entry: fromHome ? 'home' : 'link',
    });
    if (!fromHome) {
      try {
        if (!sessionStorage.getItem('lasoul-menu-viewed')) {
          sessionStorage.setItem('lasoul-menu-viewed', '1');
          track('menu_viewed', { has_session: hasSession, entry: 'deeplink' });
        }
      } catch { /* storage blocked */ }
    }
    // Once per category page, not per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category?.id]);

  // One continuous page per category, sections in menu order. Sections a diet
  // filter has emptied are left out, along with their pill.
  const sections = useMemo(
    () => subcategories
      .map((sub) => ({ sub, items: filterDiet(allItems.filter((it) => it.subcategory_id === sub.id)) }))
      .filter((s) => s.items.length > 0),
    [subcategories, allItems, filterDiet],
  );
  const activeSubId = spySubId && sections.some((s) => s.sub.id === spySubId) ? spySubId : sections[0]?.sub.id;

  const headerHeight = () => headerRef.current?.getBoundingClientRect().height ?? 0;

  // Scroll spy: the active section is the last one whose heading has reached
  // the bottom edge of the sticky header.
  useEffect(() => {
    if (searching || sections.length === 0) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (Date.now() < spyPausedUntil.current) return;
      const line = headerHeight() + 24;
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      let current = sections[0].sub.id;
      for (const { sub } of sections) {
        const el = sectionRefs.current[sub.id];
        if (el && el.getBoundingClientRect().top <= line) current = sub.id;
      }
      if (atBottom) current = sections[sections.length - 1].sub.id;
      setSpySubId((prev) => (prev === current ? prev : current));
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    window.addEventListener('scroll', onScroll, { passive: true });
    update();
    return () => { window.removeEventListener('scroll', onScroll); if (frame) cancelAnimationFrame(frame); };
  }, [sections, searching]);

  // Keep the active pill in view inside its own row. scrollIntoView rather
  // than offsetLeft arithmetic, which is mirrored (and wrong) in Arabic.
  useEffect(() => {
    const el = activeSubId ? pillRefs.current[activeSubId] : null;
    el?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [activeSubId]);

  const scrollToSub = useCallback((id: string, smooth = true) => {
    const el = sectionRefs.current[id];
    if (!el) return;
    setSpySubId(id);
    spyPausedUntil.current = Date.now() + (smooth ? 800 : 50);
    const top = el.getBoundingClientRect().top + window.scrollY - headerHeight() + 1;
    window.scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  const selectSub = (id: string) => {
    scrollToSub(id);
    // The tap only. The scroll spy moving the pill never buzzes.
    haptic('tick');
  };

  // ?section=burgers opens the page at that section — used by the home
  // screen's "Jump to" row and by the redirects from the old menu site.
  useLayoutEffect(() => {
    if (deepLinked.current || !sectionParam || sections.length === 0) return;
    const match = sections.find(({ sub }) => sectionSlug(sub.name) === sectionParam);
    deepLinked.current = true;
    if (match) scrollToSub(match.sub.id, false);
  }, [sectionParam, sections, scrollToSub]);

  useEffect(() => { if (searchOpen) searchInputRef.current?.focus(); }, [searchOpen]);

  const goBack = () => {
    const params = new URLSearchParams();
    if (table) params.set('table', table);
    if (token) params.set('token', token);
    const qs = params.toString();
    navigate(menuHome(qs));
  };

  // Keeps the table and token, and replaces history so Back still goes home.
  // The same address the home screen links to: "Pasta & Risotto" is /pasta-risotto/.
  const switchCategory = (c: CategoryRow) => {
    haptic('tick');
    const params = new URLSearchParams();
    if (table) params.set('table', table);
    if (token) params.set('token', token);
    const qs = params.toString();
    window.scrollTo({ top: 0 });
    navigate(`${categoryPath(c.name)}${qs ? `?${qs}` : ''}`, { replace: true, state: location.state });
  };

  const closeSearch = () => { setSearch(''); setSearchOpen(false); };

  /** A combo the guest has to choose for. One whose every part is fixed adds in one tap. */
  const needsChoice = (def: ComboDef | undefined) => !!def && missingSlots(def, fixedChoices(def)).length > 0;

  const quickAdd = (item: MenuItemRow, source: 'list' | 'grid', from?: DOMRect) => {
    const name = getLocalizedName(item, locale);
    const def = comboMap.get(item.id);
    if (def) {
      const choices = fixedChoices(def);
      const sale = saleView(item);
      addItem({
        id: item.id, name: item.name, name_bs: item.name_bs, name_ar: item.name_ar,
        price: comboUnitPrice(item, def, choices),
        regularPrice: sale ? comboRegularPrice(item, def, choices) : undefined,
        saleLabel: sale ? (item.sale_label ?? '') : undefined,
        image_url: item.image_url || undefined,
        combo: {
          components: def.slots.map((slot) => ({
            slot_id: slot.id, slot_label: slot.label, slot_label_bs: slot.label_bs ?? null, slot_label_ar: slot.label_ar ?? null,
            item_id: slot.options[0].item_id, name: slot.options[0].name,
            name_bs: slot.options[0].name_bs ?? null, name_ar: slot.options[0].name_ar ?? null,
            surcharge: Number(slot.options[0].surcharge),
          })),
        },
      });
    } else {
      addItem({ id: item.id, name: item.name, name_bs: item.name_bs, name_ar: item.name_ar, price: Number(item.price), image_url: item.image_url || undefined });
    }
    track('item_added', { item_id: item.id, source });
    // The photo flies into the CartBar instead of a toast; see FlyToCart.
    emitAdd({ id: item.id, imageUrl: item.image_url, from, name });
    haptic('add');
  };

  /**
   * Open a dish. With motion on, its photo first gets a shared-layout twin
   * (see OpeningPhoto) and the sheet mounts a frame later, so framer has
   * something to grow the sheet's photo out of.
   */
  const openItem = (item: MenuItemRow) => {
    clearTimeout(openingTimer.current);
    if (reducedMotion || !item.image_url) {
      setOpening(null);
      setSelectedItem(item);
      return;
    }
    setOpening({ id: item.id, phase: 1 });
    requestAnimationFrame(() => {
      setOpening({ id: item.id, phase: 2 });
      setSelectedItem(item);
    });
  };

  // ?dish=<id>: a dish's own page (/menu/<venue>/dish/<slug>) sends people
  // here; open that dish once the menu has loaded. Once only, so closing it
  // stays closed.
  const dishParam = searchParams.get('dish');
  const dishOpened = useRef(false);
  useEffect(() => {
    if (!dishParam || dishOpened.current) return;
    const item = allItems.find((i) => i.id === dishParam);
    if (!item) return;
    dishOpened.current = true;
    openItem(item);
    // openItem is a fresh function each render; the dish and the items decide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dishParam, allItems]);

  // What this page says about itself to search engines, in the guest's language;
  // the prerendered page for the same address says the same (scripts/seo-prerender.ts).
  //
  // Except while a dish opened from its own address is on screen. DishLink
  // brings it here and says which address that was; until it is closed this
  // is that dish's page, as the HTML served there says — its canonical, its
  // title — or a search engine that runs the app reads the dish's page as a
  // copy of the category's.
  const categoryLabel = category ? getLocalizedName(category, locale) : (categoryName ?? '');
  const dishPage = (location.state as { dishPage?: string } | null)?.dishPage;
  const linked = dishPage && selectedItem?.id === dishParam ? selectedItem : null;
  const dish = linked && {
    name: getLocalizedName(linked, locale), price: Number(linked.price), description: getLocalizedDescription(linked, locale),
  };
  const dishHead = dish && (vera
    ? veraDishMeta(categoryLabel, dish.name, dish.price, dish.description, locale)
    : dishMeta(dish.name, dish.price, dish.description, locale, menuOnly === false));
  usePageMeta(dishPage && dishHead ? { ...dishHead, path: dishPage, locale } : {
    title: vera ? courseTitle(categoryLabel, locale) : siteT('seo_category_title', locale, { category: categoryLabel }),
    description: vera ? pick(VERA.menuDescription, locale) : siteT('seo_category_description', locale, { category: categoryLabel }),
    path: menuCategoryPath(type ?? ''),
    locale,
  }, category !== null);

  const closeItem = () => {
    setSelectedItem(null);
    // Keep the twin while the photo shrinks back into the list.
    clearTimeout(openingTimer.current);
    openingTimer.current = setTimeout(() => setOpening(null), 500);
  };
  useEffect(() => () => clearTimeout(openingTimer.current), []);

  const blockedLabel = (item: MenuItemRow) => {
    const blocked = unorderableReason(item);
    if (!blocked) return null;
    return blocked === 'sold_out' ? t('sold_out') : windowLabel(item);
  };

  // ---- item rendering (shared by every section + search results) ----
  /**
   * The quantity control, shared by list rows and grid cards.
   *
   * A white pill sitting on the corner of the photo: "+" when the dish is not
   * in the order yet, "− 2 +" once it is. Lives on the photo because that is
   * where the eye already is, and it never covers the name or the price.
   */
  const renderStepper = (item: MenuItemRow, name: string, source: 'list' | 'grid') => {
    const inCart = cartItems.find((c) => (c.menuItemId ?? c.id) === item.id && !c.notes && !c.combo);
    const qty = inCart?.quantity ?? 0;
    const shell = 'bg-card text-foreground shadow-[0_2px_10px_rgba(20,30,25,0.18)] ring-1 ring-black/5';
    // A combo is built in its sheet: "+" opens it rather than guessing the drink.
    if (needsChoice(comboMap.get(item.id))) {
      return (
        <button
          type="button"
          aria-label={t('combo_choose_for', { name })}
          onClick={(e) => { stop(e); haptic('tick'); openItem(item); }}
          className={`w-11 h-11 rounded-full ${shell} flex items-center justify-center tap-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
        >
          <Plus className="w-5 h-5 text-primary" strokeWidth={2.5} aria-hidden />
        </button>
      );
    }
    if (qty === 0) {
      return (
        <button
          type="button"
          aria-label={t('add_item_to_order', { name })}
          onClick={(e) => { stop(e); quickAdd(item, source, e.currentTarget.getBoundingClientRect()); }}
          className={`w-11 h-11 rounded-full ${shell} flex items-center justify-center tap-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
        >
          <Plus className="w-5 h-5 text-primary" strokeWidth={2.5} aria-hidden />
        </button>
      );
    }
    return (
      <div role="group" aria-label={name} onClick={stop} className={`flex items-center h-11 rounded-full ${shell}`}>
        <button
          type="button"
          aria-label={t('decrease_item', { name })}
          onClick={() => { haptic('tick'); if (qty <= 1) removeItem(inCart!.id, 'menu_stepper'); else updateQuantity(inCart!.id, qty - 1); }}
          className="w-10 h-11 rounded-full flex items-center justify-center tap-sm"
        >
          <Minus className="w-4 h-4" aria-hidden />
        </button>
        <span className="min-w-[18px] text-center text-[15px] font-sans font-semibold tabular-nums" aria-live="polite"><RollingNumber value={qty} /></span>
        <button
          type="button"
          aria-label={t('increase_item', { name })}
          disabled={qty >= 10}
          onClick={() => { haptic('tick'); updateQuantity(inCart!.id, qty + 1); }}
          className="w-10 h-11 rounded-full flex items-center justify-center tap-sm disabled:opacity-40"
        >
          <Plus className="w-4 h-4 text-primary" strokeWidth={2.5} aria-hidden />
        </button>
      </div>
    );
  };

  const inCartQty = (item: MenuItemRow) =>
    cartItems.find((c) => (c.menuItemId ?? c.id) === item.id && !c.notes && !c.combo)?.quantity ?? 0;

  /**
   * Small, quiet labels under the name. A sale and "Combo" say what the
   * price is; beyond them, never more than one marketing badge, and "New"
   * stops on its own after its last day.
   */
  const renderBadges = (item: MenuItemRow, isSearch: boolean) => {
    const blocked = blockedLabel(item);
    const sale = blocked ? null : saleView(item, priceNow);
    const combo = comboMap.has(item.id);
    const fresh = !blocked && isNew(item, priceNow);
    // "New" is its own pill, and only while it lasts; it is the one marketing badge when present.
    const marketing = fresh ? null
      : merchBadges({ merchandising_tags: (item.merchandising_tags ?? []).filter((tag) => tag !== 'new') })[0] ?? null;
    const section = isSearch ? subNameById.get(item.subcategory_id || '') : undefined;
    // A dish tagged "Popular" by hand and one that is popular by its sales look
    // the same: one word, one style, on every card.
    const taggedPopular = !fresh && (item.merchandising_tags ?? []).find((tag) => tag !== 'new' && MERCH_LABELS[tag]) === 'popular';
    const popular = !blocked && !fresh && (taggedPopular || (!marketing && popularIds.has(item.id)));
    if (!blocked && !sale && !combo && !fresh && !marketing && !popular && !section) return null;
    return (
      <div className="flex items-center gap-1.5 flex-wrap mt-1">
        {blocked && <span className="px-2 py-0.5 rounded-full bg-foreground/80 text-[11px] font-sans font-semibold text-background">{blocked}</span>}
        {sale && <SaleBadge label={item.sale_label} percentOff={sale.percentOff} />}
        {combo && !blocked && <ComboBadge />}
        {fresh && <NewBadge />}
        {!blocked && marketing && !taggedPopular && <span className="text-xs font-sans font-semibold text-primary">{marketing}</span>}
        {popular && (
          // text-primary, not the gold accent: gold at this size is under 4.5:1 on the card.
          <span className="inline-flex items-center gap-1 text-xs font-sans font-semibold text-primary">
            <Star className="w-3 h-3 fill-current" aria-hidden /> {t('popular')}
          </span>
        )}
        {section && (
          <span className="text-xs text-muted-foreground font-sans">
            {(blocked || sale || combo || fresh || marketing || popular) ? '· ' : ''}{section}
          </span>
        )}
      </div>
    );
  };

  /**
   * The price on a row or card: struck through when on sale, "from" for a
   * combo whose choices can cost extra.
   */
  const renderPrice = (item: MenuItemRow, blocked: boolean) => {
    const sale = blocked ? null : saleView(item, priceNow);
    const def = comboMap.get(item.id);
    if (def) {
      const lowest = comboUnitPrice(item, def, fixedChoices(def), priceNow);
      const varies = def.slots.some((slot) => slot.options.some((o) => Number(o.surcharge) > 0));
      const tag = <PriceTag price={lowest} regular={sale ? lowest + Number(item.price) - sale.price : null} />;
      return varies
        ? <span className="tabular-nums">{t('combo_from', { price: priceBare(lowest) })}</span>
        : tag;
    }
    return <PriceTag price={sale ? sale.price : Number(item.price)} regular={sale?.regular} />;
  };

  const renderGridCard = (item: MenuItemRow, i: number, eager: boolean) => {
    const name = getLocalizedName(item, locale);
    const blocked = blockedLabel(item);
    return (
      <ImpressionCard key={item.id} itemId={item.id} onOpen={() => openItem(item)} className="relative cursor-pointer group">
        <div className="relative">
          <SmartImage
            src={item.image_url || undefined}
            id={item.id}
            alt={name}
            width={220}
            height={220}
            square
            sizes="(max-width: 640px) 46vw, 220px"
            priority={eager && i < 4}
            fallbackText={name}
            wrapperClassName={`w-full aspect-square ${thumbShape} ${blocked ? 'opacity-45 saturate-50' : ''}`}
          />
          {item.image_url && <OpeningPhoto itemId={item.id} src={item.image_url} alt={name} sizes="(max-width: 640px) 46vw, 220px" shape={thumbShape} />}
          {hasSession && !blocked && <div className="absolute bottom-2 end-2 z-[2]">{renderStepper(item, name, 'grid')}</div>}
        </div>
        <div className={vera ? 'pt-2.5 px-0.5 text-center' : 'pt-2 pe-1'}>
          <h3 className="leading-snug">
            <button type="button" className={`${vera ? 'text-center text-[19px] font-medium' : 'text-start text-[15px] font-semibold'} font-serif line-clamp-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded ${blocked ? 'text-muted-foreground' : 'text-foreground'}`}>{name}</button>
          </h3>
          {renderBadges(item, false)}
          <p className={`${vera ? 'font-serif text-[18px] font-medium' : 'text-[15px] font-sans font-semibold'} mt-0.5 ${blocked ? 'text-muted-foreground' : 'text-foreground'}`}>{renderPrice(item, !!blocked)}</p>
        </div>
      </ImpressionCard>
    );
  };

  const renderListRow = (item: MenuItemRow, i: number, isSearch: boolean, eager: boolean) => {
    const localizedName = getLocalizedName(item, locale);
    const localizedDesc = getLocalizedDescription(item, locale);
    const blocked = blockedLabel(item);
    const tags = getItemTags(item).slice(0, 3).filter((k) => DIET_BY_KEY[k]);
    // The portion note isolated (U+2068…U+2069, a <bdi> in text): "220 g", not "g 220", in Arabic.
    const meta = [
      item.prep_minutes != null && !blocked ? t('prep_about', { n: item.prep_minutes }) : null,
      item.portion_note ? `⁨${item.portion_note}⁩` : null,
    ].filter(Boolean).join(' · ');
    if (vera) {
      // A line of the printed menu: the photograph first, then the name, a
      // dotted leader and the price on the name's last line, the description under.
      return (
        <ImpressionCard
          key={item.id}
          itemId={item.id}
          onOpen={() => openItem(item)}
          className="relative flex gap-4 py-5 cursor-pointer transition-colors active:bg-muted/40"
        >
          {item.image_url && (
            <div className="relative shrink-0 w-[96px] self-start">
              <SmartImage
                src={item.image_url}
                id={item.id}
                alt=""
                width={96}
                height={96}
                square
                sizes="96px"
                priority={eager && i < 4}
                fallbackText={localizedName}
                wrapperClassName={`w-[96px] h-[96px] ${thumbShape} ${blocked ? 'opacity-45 saturate-50' : ''}`}
              />
              <OpeningPhoto itemId={item.id} src={item.image_url} alt="" sizes="96px" shape={thumbShape} />
              {hasSession && !blocked && (
                <div className={`z-[2] ${inCartQty(item) > 0 ? 'absolute -bottom-3 inset-x-0 flex justify-center' : 'absolute -bottom-2 -end-2'}`}>
                  {renderStepper(item, localizedName, 'list')}
                </div>
              )}
            </div>
          )}
          <div className="flex-1 min-w-0">
            <div className="flex items-end gap-2">
              <h3 className="min-w-0 leading-tight">
                <button type="button" className={`text-start font-serif text-[20px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded ${blocked ? 'text-muted-foreground' : 'text-foreground'}`}>
                  {localizedName}
                </button>
              </h3>
              <span aria-hidden className="flex-1 min-w-4 mb-[6px] border-b border-dotted border-foreground/35" />
              <p className={`shrink-0 leading-tight font-serif text-[19px] font-medium ${blocked ? 'text-muted-foreground' : 'text-foreground'}`}>{renderPrice(item, !!blocked)}</p>
            </div>
            {renderBadges(item, isSearch)}
            {localizedDesc && <p className="text-[13.5px] leading-relaxed text-muted-foreground font-sans mt-1.5 line-clamp-3">{localizedDesc}</p>}
            {(meta || tags.length > 0) && (
              <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                {meta && <span className="text-xs font-sans text-muted-foreground">{meta}</span>}
                {tags.map((k) => (
                  <span key={k} className="text-sm leading-none" title={t(DIET_BY_KEY[k].labelKey)} aria-label={t(DIET_BY_KEY[k].labelKey)}>{DIET_BY_KEY[k].emoji}</span>
                ))}
              </div>
            )}
          </div>
          {!item.image_url && hasSession && !blocked && <div className="shrink-0 self-center">{renderStepper(item, localizedName, 'list')}</div>}
        </ImpressionCard>
      );
    }
    return (
      <ImpressionCard
        key={item.id}
        itemId={item.id}
        onOpen={() => openItem(item)}
        className="relative flex gap-4 px-4 py-4 cursor-pointer transition-colors active:bg-muted/50"
      >
        <div className="flex-1 min-w-0 py-0.5">
          <h3 className="leading-snug">
            <button type="button" className={`text-start font-serif text-[17px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded ${blocked ? 'text-muted-foreground' : 'text-foreground'}`}>
              {localizedName}
            </button>
          </h3>
          {renderBadges(item, isSearch)}
          {localizedDesc && <p className="text-sm leading-relaxed text-muted-foreground font-sans mt-1 line-clamp-2">{localizedDesc}</p>}
          <div className="flex items-center gap-2 mt-2 flex-wrap">
            <p className={`text-[15px] font-sans font-semibold ${blocked ? 'text-muted-foreground' : 'text-foreground'}`}>{renderPrice(item, !!blocked)}</p>
            {meta && <span className="text-xs font-sans text-muted-foreground">{meta}</span>}
            {tags.map((k) => (
              <span key={k} className="text-sm leading-none" title={t(DIET_BY_KEY[k].labelKey)} aria-label={t(DIET_BY_KEY[k].labelKey)}>{DIET_BY_KEY[k].emoji}</span>
            ))}
          </div>
        </div>
        {item.image_url ? (
          <div className="relative shrink-0 w-[108px] self-start">
            <SmartImage
              src={item.image_url}
              id={item.id}
              alt=""
              width={108}
              height={108}
              square
              sizes="108px"
              priority={eager && i < 4}
              fallbackText={localizedName}
              wrapperClassName={`w-[108px] h-[108px] ${thumbShape} ${blocked ? 'opacity-45 saturate-50' : ''}`}
            />
            <OpeningPhoto itemId={item.id} src={item.image_url} alt="" sizes="108px" shape={thumbShape} />
            {hasSession && !blocked && (
              // "+" sits on the corner; once the dish is in the order the wider
              // "− 2 +" pill centres under the photo instead of hanging off it.
              <div className={`z-[2] ${inCartQty(item) > 0 ? 'absolute -bottom-3 inset-x-0 flex justify-center' : 'absolute -bottom-2 -end-2'}`}>
                {renderStepper(item, localizedName, 'list')}
              </div>
            )}
          </div>
        ) : (
          hasSession && !blocked && <div className="shrink-0 self-center">{renderStepper(item, localizedName, 'list')}</div>
        )}
      </ImpressionCard>
    );
  };

  const renderEmpty = (isSearch: boolean) => (
    <div className="flex flex-col items-center justify-center py-20 px-6 text-center">
      <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-4"><Search className="w-5 h-5 text-muted-foreground" aria-hidden /></div>
      <p className="font-serif text-base font-semibold text-foreground">{isSearch ? t('no_results_title') : t('no_items_category')}</p>
      {isSearch && <p className="text-sm text-muted-foreground font-sans mt-1.5">{t('no_results_hint')}</p>}
      {activeDiets.length > 0 && (
        <button onClick={() => setActiveDiets([])} className="mt-4 inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-full border border-border text-sm font-sans font-medium text-foreground hover:bg-muted">
          <X className="w-4 h-4" aria-hidden />{t('clear_filters')}
        </button>
      )}
    </div>
  );

  /**
   * `eager` marks the section the guest is actually looking at. Only its
   * first few photos load ahead of everything else; marking the first eight
   * of EVERY section eager queued ~100 downloads on open, and the section a
   * guest had jumped to showed blurred placeholders for seconds on 4G.
   */
  const renderItems = (list: MenuItemRow[], isSearch: boolean, eager: boolean) => {
    if (list.length === 0) return renderEmpty(isSearch);
    if (deferredView === 'grid') {
      return <div className={`grid grid-cols-2 ${vera ? 'px-5 pt-5 gap-x-4 gap-y-7' : 'px-4 pt-3 gap-x-3 gap-y-5'}`}>{list.map((it, i) => renderGridCard(it, i, eager))}</div>;
    }
    // Vera Italia: lines on the page, ruled, not rows in a card.
    if (vera) return <div className="mx-5 mt-2 divide-y divide-border">{list.map((it, i) => renderListRow(it, i, isSearch, eager))}</div>;
    return (
      <div className="mx-4 mt-3 rounded-3xl bg-card border border-border/70 shadow-[0_1px_2px_rgba(20,30,25,0.04)] divide-y divide-border/70 overflow-hidden">
        {list.map((it, i) => renderListRow(it, i, isSearch, eager))}
      </div>
    );
  };

  // The section the page opened at: a deep link's target, else the first.
  const eagerSectionId = useMemo(() => {
    const target = sectionParam ? sections.find(({ sub }) => sectionSlug(sub.name) === sectionParam) : undefined;
    return (target ?? sections[0])?.sub.id;
  }, [sections, sectionParam]);

  // Memoized so the scroll spy moving the active pill never re-renders items.
  const sectionsView = useMemo(
    () => sections.map(({ sub, items }, si) => (
      <section
        key={sub.id}
        ref={(el) => { sectionRefs.current[sub.id] = el; }}
        id={`section-${sectionSlug(sub.name)}`}
        aria-labelledby={`section-title-${sub.id}`}
        className={vera ? (si === 0 ? 'pt-7' : 'pt-12') : si === 0 ? 'pt-4' : 'pt-8'}
      >
        {vera ? (
          <div className="px-6 text-center">
            <h2 id={`section-title-${sub.id}`} className="font-serif italic text-[30px] font-normal leading-tight text-foreground">
              {getLocalizedName(sub as SubcategoryRow, locale)}
            </h2>
            <div aria-hidden className="mx-auto mt-3 w-12 vi-hairline" />
          </div>
        ) : (
          <div className="px-5 flex items-baseline justify-between gap-3">
            <h2 id={`section-title-${sub.id}`} className="font-serif text-[22px] font-semibold text-foreground tracking-tight">
              {getLocalizedName(sub as SubcategoryRow, locale)}
            </h2>
            <span className="text-xs font-sans font-medium text-muted-foreground tabular-nums">{items.length}</span>
          </div>
        )}
        {renderItems(items, false, sub.id === eagerSectionId)}
      </section>
    )),
    // renderItems is recreated each render; the value deps below fully determine its output.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sections, deferredView, locale, popularIds, cartItems, hasSession, subNameById, t, eagerSectionId, comboMap, priceNow, vera],
  );

  const loadFailed = categoryFailed || subsFailed || itemsFailed;

  if (loadFailed) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center px-6 text-center" role="alert">
        <p className="font-serif text-lg font-semibold text-foreground">{t('load_failed')}</p>
        <div className="mt-5 flex gap-2">
          <button onClick={goBack} className="px-4 min-h-[44px] rounded-full border border-border text-sm font-sans font-medium">{t('back_to_menu')}</button>
          <button
            onClick={() => { void refetchCategory(); void refetchItems(); }}
            className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-full bg-primary text-primary-foreground text-sm font-sans font-medium"
          >
            <RefreshCw className="w-4 h-4" aria-hidden />{t('try_again')}
          </button>
        </div>
      </div>
    );
  }

  if (category === null) return <NotFound />;

  if (!category) {
    return (
      <div className="min-h-screen bg-background">
        <div className="flex items-center gap-1 ps-2 pe-3 h-14">
          <button onClick={goBack} aria-label={t('back_to_menu')} className="w-11 h-11 rounded-full flex items-center justify-center text-foreground shrink-0">
            <ArrowLeft className="w-5 h-5 rtl:rotate-180" aria-hidden />
          </button>
          {categories.length > 1
            ? <CategoryTabs categories={categories} current={categoryName as string} locale={locale} label={t('menu')} onSelect={switchCategory} printed={vera} />
            : <Skeleton className="w-32 h-6 rounded" />}
        </div>
        <div className="px-4 space-y-3 mt-4">
          {[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-28 w-full rounded-xl" />)}
        </div>
      </div>
    );
  }

  const localizedCategory = getLocalizedName(category as CategoryRow, locale);
  const iconButton = 'w-11 h-11 rounded-full flex items-center justify-center text-foreground hover:bg-muted transition-colors shrink-0';

  // Turned off by the restaurant (every dish off): reached from an old link or
  // a tab opened before it was turned off. Said plainly, with the way back.
  if (offCategories.has(category.id)) {
    return (
      <div className="min-h-screen bg-background">
        <div className="flex items-center gap-1 ps-2 pe-3 h-14">
          <button onClick={goBack} aria-label={t('back_to_menu')} className={iconButton}>
            <ArrowLeft className="w-5 h-5 rtl:rotate-180" aria-hidden />
          </button>
          {categories.length > 1 && (
            <CategoryTabs categories={categories} current={category.name} locale={locale} label={t('menu')} onSelect={switchCategory} printed={vera} />
          )}
        </div>
        <div className="flex flex-col items-center justify-center px-6 pt-24 text-center" role="status">
          <h1 className="font-serif text-2xl font-semibold text-foreground">{localizedCategory}</h1>
          <p className="mt-2 text-sm font-sans text-muted-foreground">{t('category_off')}</p>
          <button onClick={goBack} className="mt-6 px-5 min-h-[44px] rounded-full bg-primary text-primary-foreground text-sm font-sans font-medium">
            {t('back_to_menu')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <OpeningContext.Provider value={opening}>
    <div className="min-h-screen bg-background">
      {/* About 100px at rest instead of the ~240px the first redesign used:
          title row plus section pills. Search and diet filters sit behind
          icons because most guests never use them, and on a phone with the
          browser toolbar showing every pixel of header is a pixel of menu. */}
      <div ref={headerRef} className="sticky top-0 z-30 glass">
        <div className="flex items-center gap-1 ps-2 pe-3 h-14">
          <button onClick={goBack} aria-label={t('back_to_menu')} className={iconButton}>
            <ArrowLeft className="w-5 h-5 rtl:rotate-180" aria-hidden />
          </button>
          {searchOpen ? (
            <div className="relative flex-1 min-w-0">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" aria-hidden />
              <input
                ref={searchInputRef}
                type="search"
                inputMode="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') closeSearch(); }}
                placeholder={t('search_in_category', { category: localizedCategory })}
                aria-label={t('search_in_category', { category: localizedCategory }).replace('…', '')}
                className="w-full h-11 ps-9 pe-11 rounded-full bg-muted/70 border border-border/60 text-base font-sans text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 [&::-webkit-search-cancel-button]:appearance-none"
              />
              <button onClick={closeSearch} aria-label={t('clear_search')} className="absolute end-0 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full flex items-center justify-center text-muted-foreground">
                <X className="w-4 h-4" aria-hidden />
              </button>
            </div>
          ) : (
            <>
              <h1 className="sr-only">{localizedCategory}</h1>
              {categories.length > 1 ? (
                <CategoryTabs categories={categories} current={category.name} locale={locale} label={t('menu')} onSelect={switchCategory} printed={vera} />
              ) : (
                <div className="flex-1 min-w-0 ps-1">
                  <p aria-hidden className="truncate font-serif text-xl font-semibold text-foreground leading-tight">{localizedCategory}</p>
                </div>
              )}
              <button onClick={() => setSearchOpen(true)} aria-label={t('search_in_category', { category: localizedCategory }).replace('…', '')} className={iconButton}>
                <Search className="w-5 h-5" aria-hidden />
              </button>
              <button
                onClick={() => setFiltersOpen((o) => !o)}
                aria-label={t('filters')}
                aria-expanded={filtersOpen}
                className={`${iconButton} relative ${filtersOpen ? 'bg-muted' : ''}`}
              >
                <SlidersHorizontal className="w-5 h-5" aria-hidden />
                {activeDiets.length > 0 && (
                  <span className="absolute top-1.5 end-1.5 min-w-4 h-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-bold flex items-center justify-center">{activeDiets.length}</span>
                )}
              </button>
            </>
          )}
        </div>

        <AnimatePresence initial={false}>
          {filtersOpen && !searchOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1, transition: { duration: duration.base, ease: easeEnter } }}
              exit={{ height: 0, opacity: 0, transition: exitTransition }}
              className="overflow-hidden"
            >
              <div className="px-4 pb-3 space-y-3">
                <div className="flex items-center gap-2">
                  <div className="flex flex-1 items-center gap-2" role="group" aria-label={t('view_mode')}>
                  <button onClick={() => setView('list')} aria-pressed={view === 'list'} className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-full text-sm font-sans font-medium border ${view === 'list' ? 'bg-foreground text-background border-foreground' : 'bg-card text-foreground border-border'}`}>
                    <List className="w-4 h-4" aria-hidden />{t('list_view')}
                  </button>
                  <button onClick={() => setView('grid')} aria-pressed={view === 'grid'} className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-full text-sm font-sans font-medium border ${view === 'grid' ? 'bg-foreground text-background border-foreground' : 'bg-card text-foreground border-border'}`}>
                    <LayoutGrid className="w-4 h-4" aria-hidden />{t('grid_view')}
                  </button>
                  </div>
                  {/* The language lives here on menu pages, so the header has
                      room for the category tabs. It is also on the home screen. */}
                  <LanguageSelector />
                </div>
                {presentTags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {presentTags.map((d) => {
                      const on = activeDiets.includes(d.key);
                      return (
                        <button key={d.key} onClick={() => toggleDiet(d.key)} aria-pressed={on} className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-full text-sm font-sans font-medium border transition-colors ${on ? 'bg-primary text-primary-foreground border-primary' : 'bg-card text-foreground border-border hover:bg-muted'}`}>
                          <span aria-hidden>{d.emoji}</span>{t(d.labelKey)}
                        </button>
                      );
                    })}
                    {activeDiets.length > 0 && (
                      <button onClick={() => setActiveDiets([])} className="inline-flex items-center gap-1 px-3 min-h-[40px] rounded-full text-sm font-sans text-muted-foreground hover:text-foreground">
                        <X className="w-4 h-4" aria-hidden />{t('clear_filters')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {sections.length > 1 && !searching && vera && (
          <nav className="pb-1 overflow-x-auto scrollbar-hide" aria-label={t('menu_sections')}>
            <div className="flex gap-6 w-max mx-auto px-5">
            {sections.map(({ sub }) => {
              const isActive = activeSubId === sub.id;
              return (
                <button
                  key={sub.id}
                  ref={(el) => { pillRefs.current[sub.id] = el; }}
                  onClick={() => selectSub(sub.id)}
                  aria-current={isActive ? 'true' : undefined}
                  className={`relative h-9 shrink-0 vi-caps whitespace-nowrap transition-colors ${isActive ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                >
                  {getLocalizedName(sub as SubcategoryRow, locale)}
                  {isActive && <motion.span layoutId="active-sub-line" transition={springPill} className="absolute inset-x-0 bottom-1.5 h-px bg-foreground" />}
                </button>
              );
            })}
            </div>
          </nav>
        )}
        {sections.length > 1 && !searching && !vera && (
          <nav className="flex gap-1.5 px-3 pb-2 overflow-x-auto scrollbar-hide" aria-label={t('menu_sections')}>
            {sections.map(({ sub }) => {
              const isActive = activeSubId === sub.id;
              return (
                <button
                  key={sub.id}
                  ref={(el) => { pillRefs.current[sub.id] = el; }}
                  onClick={() => selectSub(sub.id)}
                  aria-current={isActive ? 'true' : undefined}
                  className={`relative px-4 h-10 rounded-full text-sm font-sans font-medium whitespace-nowrap tap ${isActive ? 'text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                >
                  {isActive && <motion.span layoutId="active-sub-pill" transition={springPill} className="absolute inset-0 rounded-full bg-primary shadow-sm" />}
                  <span className="relative z-10">{getLocalizedName(sub as SubcategoryRow, locale)}</span>
                </button>
              );
            })}
          </nav>
        )}
        <div className={vera ? 'h-px bg-border' : 'h-px bg-gradient-to-r from-transparent via-primary/20 to-transparent'} />
      </div>

      {dishesLoading ? (
        <div className="px-4 pt-4 space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="flex gap-4 p-3 rounded-xl border border-border bg-card">
              <Skeleton className="w-24 h-24 rounded-xl flex-shrink-0" />
              <div className="flex-1 space-y-2 py-1"><Skeleton className="h-4 w-2/3 rounded" /><Skeleton className="h-3 w-full rounded" /><Skeleton className="h-4 w-16 rounded mt-2" /></div>
            </div>
          ))}
        </div>
      ) : searching ? (
        <div className="pb-40">
          {renderItems(searchResults, true, true)}
          {searchResults.length > 0 && <p className="px-5 pt-3 text-xs font-sans text-muted-foreground">{t('prices_in_km')}</p>}
        </div>
      ) : sections.length === 0 ? (
        <div className="pb-40">{renderEmpty(false)}</div>
      ) : (
        <div className="pb-40">
          {/* Said once, so every row can show a bare "12,50". */}
          <p className={vera ? 'px-5 pt-4 -mb-2 text-center font-serif italic text-[15px] text-muted-foreground' : 'px-5 pt-3 -mb-1 text-[11px] font-sans text-muted-foreground'}>{t('prices_in_km')}</p>
          {sectionsView}
        </div>
      )}

      <AnimatePresence>
        {selectedItem && (
          <MenuItemDetail
            item={{
              id: selectedItem.id,
              name: selectedItem.name,
              name_ar: selectedItem.name_ar,
              name_bs: selectedItem.name_bs,
              description: selectedItem.description || undefined,
              description_ar: selectedItem.description_ar || undefined,
              description_bs: selectedItem.description_bs || undefined,
              price: Number(selectedItem.price),
              sale_kind: selectedItem.sale_kind ?? null,
              sale_value: selectedItem.sale_value ?? null,
              sale_starts_at: selectedItem.sale_starts_at ?? null,
              sale_ends_at: selectedItem.sale_ends_at ?? null,
              sale_label: selectedItem.sale_label ?? null,
              merchandising_tags: selectedItem.merchandising_tags ?? [],
              new_until: selectedItem.new_until ?? null,
              image_url: selectedItem.image_url || undefined,
              // Allergens are the one field on this sheet that can matter
              // medically; they must always travel with the item.
              allergens: selectedItem.allergens ?? null,
              portion_note: selectedItem.portion_note ?? null,
              prep_minutes: selectedItem.prep_minutes ?? null,
            }}
            onClose={closeItem}
            // Added: no shrink-back into the list; the photo flies to the bag instead.
            onAdded={() => { clearTimeout(openingTimer.current); setOpening(null); }}
            canOrder={hasSession}
            unavailableLabel={blockedLabel(selectedItem)}
          />
        )}
      </AnimatePresence>

      {hasSession && <CartBar />}
    </div>
    </OpeningContext.Provider>
  );
};

export default CategoryPage;
