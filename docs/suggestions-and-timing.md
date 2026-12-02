# Suggestions and timing

How the app decides what to suggest, and how it estimates a wait.

Enforcement lives in `supabase/migrations/20260801090100_learning_recommendations.sql`,
`20260802090600_eta_and_context.sql` and `20260802090700_smart_suggestions.sql`,
covered by `supabase/tests/recommendations.test.ts` and `eta-and-suggestions.test.ts`.

---

## 1. The one rule

**A number the system cannot back up is not shown.**

Everything below follows from that. It is why the ETA is a range, why
`confidence: 'none'` is a real answer that renders nothing, why acceptance
rates are Bayesian-smoothed, and why the uplift figure has a holdout behind it.

A confidently wrong estimate is worse than no estimate, because the guest starts
counting.

---

## 2. How long things take

Two sources, in order of preference:

| source | when used |
| --- | --- |
| `observed` | ≥ 5 completed services, median of `ready_at − started_at` |
| `menu` | `menu_items.prep_minutes`, set by a manager |
| `unknown` | neither — **no estimate is shown at all** |

Median, not mean: a ticket left open across a shift change is not a cooking
time, and one of them would drag a mean permanently. Samples over two hours are
discarded outright.

Below five services the observed figure is noise, so the menu setting wins.
Acting on one sample would make the estimate swing wildly between orders.

`refresh_prep_stats(days)` recomputes. **Menu intelligence → "Are our prep times
honest?"** shows the manager where the setting and reality disagree by three
minutes or more.

## 3. Kitchen load

`kitchen_load()` returns, per station, the outstanding item count and the
**backlog in minutes** — the unit a cook thinks in. Nine drinks and nine steaks
are different nights.

`load_factor = backlog_minutes / restaurant_settings.kitchen_capacity_minutes`.

Capacity is a single configurable number (default 25), not a headcount
calculation. Nobody tells this system how many cooks are on tonight, and
inventing a divisor would produce a precise-looking figure built on a guess.
**Tune it against real service — it scales every ETA.**

## 4. The estimate

`guest_order_eta(order_id)` returns a range, a confidence, and what it is based
on.

```
low  = slowest dish + (backlog ahead / capacity) + manual delay
high = (slowest dish × 1.35) + same
```

- **Slowest dish, not the sum.** A burger and a coffee arrive together, in
  burger time.
- **Backlog excludes the order's own lines.** A table is not quoted a longer
  wait because of the food it just ordered.
- **`kitchen_delay_minutes` still applies on top.** It exists for what no model
  sees — one cook off sick.

| confidence | meaning |
| --- | --- |
| `high` | every dish has real history |
| `medium` | menu settings only |
| `low` | at least one dish on the order is unknown |
| `none` | nothing to estimate from — **the UI shows nothing** |

---

## 5. What gets suggested

Score, all normalised to 0–1 before weighting (weights configurable in
**Ordering & service**):

| signal | default | source |
| --- | --- | --- |
| curated | 40% | an explicit rule someone wrote |
| observed | 25% | lift from real baskets |
| learned | 25% | smoothed acceptance, **per daypart** |
| margin | 10% | `margin_score`, internal, never shown |
| exploration | 15% | decays with impressions, hashed per session. **Keep it on:** in the offline simulator, switching it off cost about 15% of suggestion margin. (Under the opt-in learner v4 the dial instead sets how far P(taken) is drawn from its posterior — see *The learner* below.) |

minus a **capacity penalty** — see below.

### Dayparts

`morning` (<11), `lunch` (<16), `afternoon` (<18), `evening` (<23), `late`.

Acceptance is learned per `(pair, placement, daypart)` **and** all-day. The
daypart row is used where it has support; the all-day row is the fallback.
Coffee is a good suggestion at 09:00 and a poor one at 22:00, and a single
all-day rate is wrong at both ends.

Keeping *only* dayparts would split a pair's evidence five ways and leave every
bucket too thin to learn from — hence both.

### Capacity penalty

Bites only past `load_factor > 1`, scaled by how slow the dish is relative to a
ten-minute yardstick, capped at 0.35.

**Bar items are never penalised.** Pouring a drink does not compete with the
pass, and under load a drink is exactly the right thing to offer.

### Hard filters — scoring cannot override these

1. Not already in the cart.
2. Orderable now (`is_available` **and** inside its time window).
3. Not from a subcategory already in the cart, unless it is an upgrade, add-on
   or after-meal suggestion.
4. Retired: shown ≥ `reco_retire_after_impressions` and accepted below
   `reco_min_acceptance`.
5. **Diet.** If every line in the cart is vegetarian/vegan, only conforming
   items may be suggested.
6. **Allergens.** Anything carrying an allergen the guest has filtered out is
   excluded.

A diet is inferred **only when the cart contains food**. A cart holding one
black coffee is technically 100% vegan; reading that as a declaration would
quietly hide every meat dish from someone who has ordered nothing but a drink.

### Basket completion

A cart-**shape** rule, distinct from item-to-item pairing: a cart with food and
no drink gets a drink suggested.

The affinity table structurally cannot do this — it only knows which items
appear *together*, so it can never notice something absent.

### What a head waiter would do

Since `20261031120000_reco_quality.sql` (tested in
`supabase/tests/reco-quality.test.ts`):

- **One of each before two of anything.** The best card stays first; then the
  best of each other group (cold drink, hot drink, sweet, starter, fries…)
  before a second of any. A burger gets a drink, then fries. "No thanks" to
  one moves its whole group back for the visit.
- **A drink each, not two.** Cold drinks are offered with food only while the
  table has fewer than one per person, this round or an earlier one. A kids'
  dish counts toward the kids' drinks, not the grown-ups'.
- **The dish page is about the dish.** Something that only goes with another
  dish in the cart ranks below what goes with this one.
- **Learned means specific, not popular.** A pair learned from tables counts
  only when those tables take the drink clearly more often (×1.5, on a
  cautious reading) than comparable tables of another kind. Coca-Cola, which
  goes with everything, no longer becomes every pasta's first drink.
- **What guests take decides.** Once a pair has its own record, that record
  replaces the owner's priority on the same scale: a pair taken often rises,
  one ignored falls. The cart and the dish page share their record until
  each has its own.
- **Fit rows may belong to one restaurant** (`reco_fit.venue_id`,
  `reco_clash.venue_id`; empty means both), so a rule for Vera Italia never
  changes La Soul.

### Suggestions that earn (`20261121100000_reco_earn.sql`, policy `v3-earn`)

On 21 November 2026 the live figures said the slot was spent on what tables
order anyway: 2,621 suggestions seen, 11 paid; the dish page 3 paid in 1,849
sightings (0.16%, 95% interval 0.05–0.43%) against the cart's 8 in 648 (1.2%,
0.59–2.32%; Fisher p = 0.0015), mostly "→ Cappuccino" pairings that never
converted while coffee follows 37–64% of mains. Five changes, all in the
ranker's SQL ([measuring-upsell.md §16](measuring-upsell.md) has the
statistics and the simulator result):

- **A take is worth what it adds, not what it costs.** `reco_attach_rates`
  (rebuilt with menu intelligence, last 56 days) holds, per restaurant,
  daypart and kind of thing, the share of food visits that order it, the share
  that order it later, and the average margin of what they order. A table that
  would have ordered that kind of thing anyway swaps one dish for another and
  adds only the difference in margin, so expected profit is p(taken) × (margin
  − the margin displaced), where the displaced margin is the share of takes
  that come from such tables (2 o / (1 + o); o = the share that orders it
  anyway; such guests assumed to accept twice as readily) times what they
  would have ordered (`reco_displaced_cm`; only the first portion of a "one
  each" offer displaces anything). Coffee at breakfast, ordered by 4 tables in
  5, keeps almost none of its margin; a dearer drink for a table that orders a
  cola anyway keeps the difference; a dish nobody orders anyway keeps all of
  it. The priors that say how likely a guest is to take it are not scaled.
- **Failing house pairings give way within weeks.** With s paid in n seen,
  the Jeffreys posterior Beta(s + ½, n − s + ½): when the chance the pair
  converts at 4% or better is under 5%, the pair is **Weak** and its house
  priority counts a quarter. 0 in 47 sightings, 1 in 96, 2 in 137; 1 in 8 and
  1 in 12 are not. A pair never taken in 15 sightings whose dish fails the
  same test from every *other* source (seven breakfasts "→ Cappuccino") is
  Weak too; the pair's own sightings are never counted against itself. Soft
  and reversible: it stays eligible, is re-judged every refresh and rises
  again with takes. Retirement (the old rule) is unchanged. The admin's
  Learning / Working / Strong / Weak / Retired column uses the same test.
- **The dish page offers a true complement or nothing.** Something tables
  order with the dish (co-purchase, or what tables taught), or a house
  pairing that is not Weak. Filler with nothing behind it (a drink to
  complete the basket) shows only where most tables would not have ordered it
  anyway; with no record it always does, so a new restaurant behaves as
  before. The moment otherwise goes to the cart. One dish view in seven
  (stable per visit) skips the rule so the page keeps learning.
- **After the meal it picks for the table.** A rule written for a dish or a
  section applies only when the table had it; "any order → …" is the house's
  default at half weight; the desserts and coffees this daypart's tables
  choose (their share of their section now) join the shortlist. The card
  sits directly under the total on the running tab, headed "Something to
  finish with?" (`reco_to_finish`, en/bs/ar), instead of below the order
  card, which by then only says "Served".
- **Daypart.** Dessert after a main is 0% in the morning, 19% at lunch, 37%
  in the evening, coffee 37–64%: the attach rates are per daypart, and the
  after-meal daypart candidates follow what each daypart's tables choose,
  without a rule per hour.

Kept: v3, exploration (15), every guardrail, retirement, the v4 ranker (off).

### The learner: v3 (default) and v4 (opt-in)

`restaurant_settings.reco_learner` chooses the ranker (`20261116130000_reco_learner_v4.sql`):

- **`v3` (default)** — everything above, unchanged.
- **`v4`** — the same ranker with P(taken) drawn from each candidate's
  posterior (Thompson sampling, seeded per visit) instead of the novelty bonus,
  and the posterior learned per guest language (en/bs/ar). Switch a restaurant
  with `UPDATE public.restaurant_settings SET reco_learner = 'v4' WHERE venue_id = …;`
  — a policy change, so the restaurant's running experiment closes and the
  always-on check opens the next under `v4-thompson-context`.

**Why v4 is off:** in the offline simulator (`supabase/tests/reco-simulator.test.ts`,
La Soul's real menu, 3 seeds × 6 weeks × 36 tables a day) v4 earned **5% less
margin per table** than v3 where tourists and locals differ in taste and **2%
less** where they do not; at half strength −1% and −4%. It explores more than v3,
and six weeks of one café is too little data per language for the context to pay
that back. Every decision now records the guest's language anyway, so a later
v4 can be judged on real per-language data. Full results:
`pass2-scratch/reco/SIMULATION.md`; mechanism: [measuring-upsell.md §14](measuring-upsell.md).

## 6. Substitution

`guest_get_substitutes(item_id)` — for when something has run out.

1. A curated `alternative` rule.
2. Same subcategory, within 40% on price.
3. Nothing.

Third is a real outcome. An unrelated dish offered as a substitute is worse than
an honest "sorry, that is off tonight".

## 7. Is any of it working?

> **Since `20261116120000_reco_always_measured.sql` it is always measured.**
> 10% of each restaurant's tables see no suggestions (an "Always-on check",
> opened by itself), and `reco_profit_check()` / the admin card *Are
> suggestions earning?* reports extra margin per week from the cautious end
> of a 95% interval. See [measuring-upsell.md §13](measuring-upsell.md).

> **The measurement described below has been substantially rebuilt.** It was
> assigned per session but analysed per order, counted tips as uplift, and
> re-bucketed its own history when the holdout dial moved. See
> [measuring-upsell.md](measuring-upsell.md) for what it does now.


`reco_holdout_pct` (0–50) withholds suggestions from a deterministic slice of
sessions. **Menu intelligence → "How much of that is really the suggestions?"**
compares the two groups and reports `reliable: false` below 100 orders a side.

Attribution is measured in money that actually arrived — `suggestion_conversions`
is written server-side at order time against the server-computed line price, not
from clicks. A client claiming a suggestion it never saw can over-credit an
internal dashboard; it cannot affect a total.
