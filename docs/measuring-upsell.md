# Measuring what the suggestions earned

How the app decides whether its own recommendation engine is worth having, and
why several obvious ways of answering that are wrong.

Enforcement lives in `20260803002004_dc2b05ee-….sql` (experiment integrity —
originally written as `20260804090000_experiment_integrity.sql`, applied live
under Lovable's timestamp), `20260803002115_d9fa33c5-….sql` (the decision
ledger, originally `20260804090100_decision_ledger.sql`),
`20260804090600_app_impact.sql`, and `20261024150000_analytics_fixes.sql`
(projection window, per-visit revenue per guest, verified acceptance, the
shared "looked at, not ordered" rule). Covered by
`supabase/tests/experiment-integrity.test.ts`, `decision-ledger.test.ts`,
`maintenance-and-impact.test.ts` and `analytics-fixes.test.ts`.

---

## 1. The rule

**Fix the evidence before building anything that learns from it.**

A sophisticated ranker on untrustworthy inputs is worse than a simple one on
trustworthy inputs, because it is confidently wrong. Every decision below
follows from that.

## 2. Three ways the measurement was wrong

All three inflated confidence, which is the dangerous direction — a number that
looks solid and is not.

### Wrong unit of analysis

Treatment is assigned per **table session**. The comparison averaged per
**order**. Three rounds from one table are not three independent observations —
they share a party, an occasion and an appetite. Treating them as independent
understates the standard error and can manufacture significance from nothing.

There is a regression test for this: both arms spend identically per visit, but
the treatment arm splits its spend across three rounds. Per-order maths sees 90
tightly-clustered samples against 30 and reports a confident gap. Per session
the difference is zero.

The unit is now `session_outcomes`, one row per visit.

### Tips counted as uplift

`orders.total` is items **plus tip**. A tip is the guest's generosity, not an
effect of a suggestion, and it is high variance — so including it both biased
the mean and widened the interval, making a real effect harder to see and a
fake one easier. Refunds were ignored entirely.

`net_sales = items − tip − refunded`.

### The experiment re-bucketed its own history

Membership was a hash of the *current* holdout percentage, evaluated at read
time. Moving the dial silently reassigned past orders. Assignment is now a
stored random draw written once at session open, and a trigger refuses to let
it change.

## 3. Experiments are versioned

The old design could only answer "suggestions versus none". The moment the
ranking policy changes, that question changes with it, and mixing both in one
report makes the result meaningless.

- `experiments(name, policy_version, holdout_pct, started_at, ended_at)`
- Only one runs at a time — two overlapping experiments assigning the same
  sessions would interfere and neither would mean anything.
- A policy change opens a **new** experiment. Never append.

## 4. Nothing is reported until the experiment is healthy

| Check | What it catches |
| --- | --- |
| **SRM** | A configured 10% holdout delivering 30%. Something is assigning wrongly and the estimate is worthless, so the result is **suppressed**, not caveated. |
| **Power** | Says how many more sessions are needed and roughly how many days. "Too early" tells an owner nothing and invites them to refresh for a fortnight. |
| **Guardrails** | Ratings and time-to-served per arm. An engine that lifts spend while degrading service has not won, and nothing previously would have noticed. |

Status is one of `not_running`, `too_early`, `invalid_srm`,
`no_measurable_effect`, `positive`, `negative`. **`no_measurable_effect` is a
real finding**, not a missing one.

## 5. The money projection is deliberately cautious

Computed from **`ci_low`**, never the point estimate. A dashboard that
overstates once is never believed again, so the figure shown is the one the
data supports even at the pessimistic end.

The daily rate behind it is **visits per day the experiment actually ran**
inside the window (`measured_days`, floored at one day), not visits per day of
the window. Dividing by the whole window understated the money by the share of
the window that predated the experiment — five times over for an experiment
started six days into a 30-day view.

## 6. The decision ledger

Client-fired events could not be trusted in four ways: they fired on mount, a
remount re-fired them, the cart placement rendered from two components, and
"accepted" meant a tap on an order that might later be cancelled.

Now:

- **Every decision is recorded server-side** — the chosen item, the shortlist,
  the policy version, the arm, and the action probability. Propensities are
  logged while they are trivially `1.0`, because retrofitting them is
  impossible and without them no future policy can be evaluated off-policy.
- **Including the decision to suggest nothing.** That row is the denominator.
  Without it you can measure the acceptance rate of suggestions that were made,
  but never how often the engine had nothing useful to say.
- **An impression is a sighting** — half-visible for 400 ms — deduped by
  primary key, so the count is right regardless of what any client does.
- **Acceptance means paid for**, joined through `suggestion_conversions.decision_id`
  to a completed order.

Menu Intelligence reads acceptance this way (`suggestion_impact().seen` and
`.paid`). The older client counts (`shown`, `accepted`) are still returned,
because they are the only history from before the ledger, and the page labels
them **taps** whenever it has to fall back to them.

## 7. Attributed revenue is an upper bound, and says so

It counts the whole line every time a guest takes a suggestion, including the
coffee they were always going to order. It is useful and it is not causal. On
the impact page it sits **below** the holdout figure, explicitly labelled.

The same goes for "average order with a suggestion vs without" in Menu
Intelligence: guests who take a suggestion were already the bigger spenders,
so the gap is selection as much as effect. It sits under the holdout card,
labelled *upper bound, not causal*.

Menu Intelligence shows only a short holdout summary — same function, same
type, per visit and in net sales — and links to the impact page for the full
read (split health, power, guardrails). Before, it read fields the function no
longer returned and showed zeros for both arms.

**Revenue per guest** is per visit: a party's whole net spend divided by its
head count once. Dividing each order by the full party, as it did before,
counted a four-top's three rounds as three quarter-sized guests.

## 8. Contribution margin, only if you enter costs

`margin_score` is an ordinal 0–100 a manager sets to say "push this one". No
arithmetic turns it into money. Set `menu_items.food_cost` and the impact page
can report margin; until then it reports net sales and states the coverage.

## 9. Thompson sampling, gated

The sampler **is built**, and it is **off**. `bandit_readiness()` decides when
it turns on:

| Check | Status |
| --- | --- |
| Impressions server-verified and deduped | passes |
| Acceptance linked to a paid outcome | passes |
| Action probabilities logged | passes |
| ≥2000 decisions | needs real service data |
| ≥15 pairs with 50+ impressions each | needs real service data |
| Any verified conversions | needs real service data |

The three failures are one fact stated three ways: none of this has run in a
real service yet. At roughly 50 sessions a day it is three to four weeks.

### What it changes

`smoothed_acceptance` returns the posterior **mean** and throws the variance
away:

| | shown | accepted | score | actually plausible |
| --- | --- | --- | --- | --- |
| A | 4 | 4 | 0.294 | 8%–51% |
| B | 400 | 100 | 0.244 | 20%–29% |

A outranks B permanently on four data points, and nothing in the system knows
one of those numbers is a guess. `sample_acceptance` draws from each posterior
instead: A still leads, as it should on the evidence, but takes **67.9%** of
the impressions rather than 100%, so B keeps the rest and A's guess resolves
into a fact within a couple of weeks. A pair that is genuinely bad — 2% over
400 shows — wins **0.0%**, so exploring does not cost exploitation.

The existing exploration term already favours new pairs, but it keys on
**novelty**: `0.15 × 30/(30+shown)`. A pair seen 100 times with wildly
inconsistent results decays exactly like one seen 100 times with consistent
results, though the first plainly deserves more testing.

Expect a modest gain. Bandits pay off with many arms and heavy traffic; a café
with ~50 items finds its good pairings a few weeks sooner and wastes fewer
impressions in the meantime. Phases 3 and 4 — seeing the whole visit, learning
pairs across rounds — are what made suggestions *better*. This only allocates
impressions between candidates the ranker already produced.

### Turning on

`maybe_enable_sampling()` runs nightly inside `run_daily_maintenance()`. It is
one-way: it will switch sampling **on**, never off, because "off" is a
judgement about whether the thing is working and that belongs to a person, not
to a cron job that has just watched a quiet week.

It also **closes the running experiment**, because an experiment compares one
policy against no suggestions and swapping the ranker underneath it would
average two treatments into a number describing neither. Start the next one
from the Impact page.

To stop it by hand:

```sql
UPDATE public.restaurant_settings SET reco_sampling_enabled = false WHERE id = 1;
```

### Propensities under sampling

Under a sampled policy the action probability is no longer 1.0 and is not
cheaply computable — it needs Monte Carlo over every candidate's posterior.
Rather than log a wrong number, each decision records the posterior **inputs**
per candidate, so the propensity can be reconstructed exactly offline if
anyone ever needs off-policy evaluation.

## 10. Regulars

`guest_profiles` is keyed on the **device** that opened a table, never a
person — phones get shared and replaced, and calling a client id an identity
produces confident nonsense about a tablet behind the bar.

Attribution is per session via `table_sessions.host_client_id`. A guest who
*joins* someone else's table is not a separate visit; their spend lands in the
host's session. That is a real limitation, stated rather than hidden.

`guest_forget_me` clears the phone, deletes the profile, unlinks the sessions,
**and rotates the local client id** — without that last step the device
rebuilds the same profile on its next visit and the deletion is cosmetic. The
orders survive: a privacy request must not put a hole in the day's
reconciliation.

## 11. Suggestions v3: what it learns from, and how to get an answer in a month

`20261025100000_reco_learning_v3.sql` and `20261025110000_reco_measurement.sql`.
Covered by `supabase/tests/reco-learning-v3.test.ts` and
`reco-measurement.test.ts`.

### The learning counts are the ledger's

Until v3 the nightly job still built `suggestion_stats` — the numbers the
ranker learns from and retires pairs by — out of browser events: a card could
count as "shown" without being the decision's choice, and a tap on an order
that was later cancelled counted as a success. Now, from the first decision
the ledger holds:

- **shown** is a decision whose dish was seen (an impression, or proof enough:
  a dismissal or a paid line), once per decision;
- **accepted** is that decision's dish on a completed order;
- **dismissed** still comes from browser events, joined by decision id, for
  diagnostics only.

Browser events count only for the time before the ledger began, and age out
of the 90-day window. `bandit_readiness()` has a new check,
`stats_learn_from_ledger`, that passes once 90% of counted sightings come from
the ledger. The card itself now reports a sighting only for the decision's
own dish.

### What changed in the ranking, briefly

- A pair is used only when its **EB05** — the pessimistic end of a shrunk
  observed/expected ratio — is above 1. Raw lift called two dishes ordered
  once, together, a perfect match. Orders fade with a 45-day half-life instead
  of disappearing at 90 days. `lift`, `confidence`, `pair_orders` and
  `a_orders` keep their old 90-day meaning for the screens that quote them.
- A dish with no history of its own can be suggested from its **section**:
  "burgers go with fries", offered as the fries that sell at this time of day.
- A new pair starts from what its dish does at the same placement elsewhere
  (`suggestion_priors`), not from one global guess. A pair is **retired** only
  when even the optimistic end of its record (95th percentile) is under the
  floor — "2 in 60" at a dish that sells at 6% elsewhere is bad luck, not a
  verdict.
- Candidates are ranked by **expected profit**, P(taken) × unit margin from
  `menu_unit_margins()`, against the best on the shortlist. Until a pair or
  its dish has a record, every candidate's P(taken) is the same guess, so the
  margin used is blended towards the shortlist average in proportion to how
  little is known: otherwise "expected profit" would just mean "most
  expensive", which the price rule exists to stop. `margin_score` is now a
  ±0.05 nudge.
- A dish this table has already seen suggested and passed over loses 0.15 per
  sighting. No alcohol before `reco_alcohol_from` (12:00), to a table with a
  kids' dish, or to a guest filtering for halal — curated pairs included.

The policy version is now `v3-profit` (`v3-profit-thompson` once sampling is
on), and the migration closes any experiment that was running.

### Why spend per visit takes so long, and what helps

Visits differ mostly because parties differ: a table of six spends five times
a table of one. That spread is noise as far as the comparison is concerned,
and it is large. The number of visits needed to see an effect δ on a mean
with spread σ, at 80% power and 5% significance, is

    visits = 7.85 · (σ/δ)² · (1/h + 1/(1 − h))        h = share held out

so a 10% holdout needs `(10 + 1.11) / 4 = 2.8` times the visits of a 50/50
split. Illustration only — the impact page computes it from real data: if σ
is 80% of the average visit and the effect is 5%, a 50/50 test needs about
8,000 visits; at 150 visits a day that is 54 days, and at 10% it is five
months.

Two things bring that into a month:

1. **Adjusting for what was known before any suggestion could act**
   (CUPED / ANCOVA). Covers, daypart, weekday or weekend, and the value of the
   cart when the engine was first asked — before it could have shown anything,
   in either arm — are combined into one predicted spend per visit, and the
   comparison is made on what that prediction does not explain. It estimates
   the same effect as the plain difference; when party size is what makes
   visits differ, its interval is several times narrower. The impact
   comparison returns it as `adjusted`, with `variance_reduction_pct` and its
   own `days_to_answer`. `status` is still the plain comparison.
   - Caveat: the first cart value is only recorded from v3 on; older visits
     use the average, which is honest (it carries no information) but helps
     less.
2. **Attach rates**, which move much more than spend and are much less noisy:
   - `attach.after_meal` — of visits with a main served, the share that then
     ordered a dessert or a hot drink;
   - `attach.drink_with_main` — of visits whose first round had a main, the
     share with a drink in that round.
   Each with a two-proportion interval. They answer "do the suggestions do
   what they are for" weeks before spend can.

`experiment_power()` now reports `days_to_answer` at the running split and
`days_to_answer_at_50`.

### Running a 3–4 week 50/50 test

The default holdout is unchanged (0: everybody sees suggestions). To measure:

1. **Admin → Ordering & service → Measurement holdout**: set **50**, then
   press **Start measuring at 50%**. (The Impact page's button starts a 10%
   holdout; the number box alone starts nothing — assignment is recorded per
   table when it opens, under a running experiment.) Starting closes any
   experiment already running.
2. **Change nothing about the ranking for the duration**: weights, curated
   pairs you are unsure of, the alcohol time. A change mid-test blends two
   treatments into one number. One thing can change on its own: if the
   nightly job switches Thompson sampling on, it closes the experiment (the
   policy changed). If `bandit_readiness()` is close to passing, start the
   test after it does.
3. **Do not stop when it first looks good.** Peeking and stopping at the first
   significant day finds effects that are not there. Read it at the end of
   week three; let it run to week four if `adjusted.days_to_answer_at_50` says
   so.
4. **Read, in order**: `srm.healthy` (if false, nothing else counts);
   `guardrails` (ratings, minutes to served); `attach.after_meal` and
   `attach.drink_with_main`; `adjusted` for net spend per visit; the plain
   difference last.
5. **Stop it** (`stop_experiment`, which also sets the holdout back to 0), or
   keep a small ongoing holdout (5–10%) as a smoke alarm rather than a
   measurement.

It costs something: for those weeks half the tables see no suggestions. If
the suggestions work, that is real money not earned — the price of knowing
whether they do, paid once.

## 12. Relevance first, then profit (`20261025160000_reco_profit.sql`)

The engine's objective is the extra contribution margin a suggestion adds to
a visit — without the guest ever being offered something silly. So relevance
is a **gate**, not a weight:

- every dish has a kind (`reco_kind`: burger, pasta, breakfast, dessert,
  pastry, coffee, refresher, soft drink, ...);
- a candidate that is not one of the owner's pairings is considered only if
  `reco_fit` says its kind goes with something on the table; `reco_clash` and
  `reco_vetoed` remove what never belongs (a second main or side, cake before
  11:00, a croissant in the evening, sweets with a frappé, a kids' dish, an
  energy drink, a box for sharing);
- learned co-occurrence and popularity only *rank* what passed; if nothing
  passes, the card stays empty.

Among what passed, expected profit decides: P(taken) × unit margin. Before a
pair has a record, P(taken) is assumed to fall with the square of how far the
price overshoots a comfortable share of the table's average line (40% for a
drink or side, 80% for a dessert or starter), and the value term carries 30%
of its weight; both give way to the pair's own record as it builds. A table
with more people than drinks is offered one each at the cart and on the
running tab ("Just one" is always a tap away); the decision records the
quantity offered, the paid line what was bought.

`supabase/tests/reco-waiter-scenarios.test.ts` runs 70 tables at five times of
day on the real menu and fails if any first suggestion is one a good waiter
would not make. Regenerate the readable table with
`WAITER_REPORT=out.md npx vitest run supabase/tests/reco-waiter-scenarios.test.ts`.

## 13. Always measured, in margin (`20261116120000_reco_always_measured.sql`)

Until this file nothing was measured unless a manager pressed a button, and
the nightly switch to the sampler closed the experiment without opening the
next. Now:

- **`restaurant_settings.reco_auto_holdout_pct`** (default 10, 0 = off). Every
  15 minutes (pg_cron where it exists; without it, when a manager presses
  **Measure** on the card below) `reco_keep_measuring()` makes sure each restaurant with suggestions
  on has an experiment. If none runs, an **Always-on check** opens under the
  current policy version. When the policy or the holdout changes, the check
  is closed and the next one opened, so each policy is measured on its own.
  A manager's own experiment (Impact page, Ordering & service) is never
  touched, and a manager's **Stop** also sets the always-on holdout to 0.
  The test harness and the offline demo have no pg_cron, so nothing opens by
  itself there.
- **`reco_profit_check(_days)`** — contribution margin per visit (net sales
  less food cost; the role's default cost share where no food cost is
  entered, with the share of sales that is estimated), with suggestions vs
  without, a Welch 95% interval, and **per week from the cautious end**
  (low end × tables that saw suggestions per week). `too_early` until each
  side has 30 visits over at least 7 days, with how many more tables that
  takes; `no_clear_difference` with how many more would tell at the
  difference seen so far. Also drink-with-food, dessert-after-a-main and
  coffee-after-a-main per daypart and arm.
- **Admin card** `src/components/admin/RecoProfitCard.tsx` ("Are suggestions
  earning?", top of *What the app earned*), with Pause / Measure. Looking at
  it never starts a check: that would replace the page's last finished
  result with an empty new one.

At 10% the plain comparison needs months to resolve a small effect (§11);
the per-week figure stays "too early" or "no clear difference" until it can
honestly say more. Run a 50/50 test (§11) when a decision depends on it.
The cost: one table in ten sees no suggestions, for good.

## 14. Learner v4: Thompson sampling and the guest's language — built, measured, off (`20261116130000_reco_learner_v4.sql`)

Generated by `pass2-scratch/reco/gen_v4.py` from the live ranker; every
change is marked `v4` in the SQL. `restaurant_settings.reco_learner`
**defaults to `v3`** (the ranker of §12, exactly as it was): applying the file
changes no ranking and closes no experiment. What it adds for every
restaurant is the guest's language on every decision and the per-language
record (`suggestion_context_stats`), so v4 has real data whenever it is tried.

**Result (offline simulator, §15):** v4 earned 5.1% less expected margin per
table than v3 where languages differ in taste and 2.3% less where they do not
(at dial 7: −1.4%, within noise, and −4.0%). It explores more than v3's
bounded bonus, and the per-language record of one café stays thin for weeks.
Hence off. What v4 does when switched on:

- **P(taken) is a draw from each candidate's posterior**, seeded by the
  table session (the card holds still while a guest looks), as far from its
  mean as `reco_exploration` allows (15 = a full Thompson draw, 0 = the mean:
  then v4 ranks exactly as v3, which `reco-learner-v4.test.ts` holds on ten
  carts and placements). The novelty bonus is gone; a pair plainly bad after
  forty sightings stops being shown, a promising one keeps its turn until it
  is known. The §9 gate is not needed: the sampler's preconditions (verified
  sightings, paid acceptance, logged propensities) all hold, and the dial is
  the switch. `bandit_readiness().sampling_enabled` is true under v4.
- **The guest's language is context.** Every decision records it, the
  refresh rebuilds `suggestion_context_stats` (sightings and paid takes per
  pair or dish, placement and language), and `reco_posterior_v4` builds the
  posterior in levels — the dish in this language, the pair in the other
  languages, the pair in this language — each shrunk to the one above
  (languages may differ by about what 40 sightings would show). No language
  record: the pair's own record, as before.
- **The ledger's probability** is the choice's under the sampling in force
  (200 joint posterior draws), and each candidate's posterior mean and spread
  are stored in `candidates`.
- Policy version `v4-thompson-context`. `maybe_enable_sampling()` has nothing
  to switch under v4 and does not close the experiment for it. Changing
  `reco_learner` closes the restaurant's running experiment (trigger
  `trg_reco_learner_changed`): a policy change starts a new one.

Everything else — relevance gate, hard filters, head-waiter rules, expected
profit, the halal and alcohol rules — is unchanged.

## 15. The offline simulator (`supabase/tests/reco-simulator.test.ts`)

Off unless `RECO_SIM` is set. La Soul's real menu and every migration in
PGlite; simulated tables (daypart, party size, language) ask exactly as the
guest app does, take the first card or not by hidden tastes the engine cannot
see, and pay; each simulated night runs the production refresh. Two rankers
on the same tables with the same luck. The hidden tastes are assumptions
(base rate by kind and placement, random appeal per dish, price sensitivity,
and in the "tourists" world a taste per language), so it shows how a ranker
learns, not what real guests will do — that is the always-on holdout's job.

Findings on 16 November 2026 (3 seeds × 6 weeks × 36 tables a day): v3 beat
v4 (above); v3's exploration is worth about 15% of suggestion margin against
none; under v3 the card shown went from 58% to 77% of the best card on its own
shortlist between week 1 and week 6; the 10% holdout costs at most ~61 KM of
margin a week at that volume. Results and method:
`pass2-scratch/reco/SIMULATION.md`.

Since 21 November 2026 the simulator also has a **`live` world** and a third
ranker. `RECO_SIM_WORLD=live` is the tourists world plus what the live figures
show: guests look at a dish page before the cart (a seventh of the cart's take
rate), tables order coffee, dessert and drinks on their own at the live daypart
rates, a take of something the table would have ordered anyway swaps it (so
only the margin difference is new money; such tables take a card twice as
readily), and the after-meal card comes once a main is served, all day. Its
result is `added` (what the tables kept less what they would have kept with no
suggestions) and `expAdded` (the same, expected, with no luck in it), per
placement. `RECO_SIM=earn` runs v3 with `20261121100000_reco_earn.sql`;
`RECO_SIM_ABLATE=factor,weak` switches parts of it off;
`RECO_SIM_RATE=0.08` scales every take probability to La Soul's live rates.
Results: §16.

## 16. Suggestions that earn (`20261121100000_reco_earn.sql`, policy `v3-earn`)

Generated by `pass2-scratch/reco/gen_earn.mjs` from the live ranker
(`reco_rank_scored_v3`), `refresh_menu_intelligence` and
`suggestion_performance`; every change is marked `earn` in the SQL. Policy
version `v3-earn` (`v3-earn-thompson` with sampling), so the always-on check
(§13) closes the old ranker's experiment and measures this one on its own.
v3 stays the ranker, exploration stays on, v4 stays off.

### What the live figures said (lasoul.net/admin, 28 days to 21 Nov 2026)

| | asked | had a card | seen | tapped | paid | paid per sighting |
| --- | --- | --- | --- | --- | --- | --- |
| dish page | 2,749 | 2,401 | 1,849 | 12 | 3 (36 KM) | 0.16% (95% interval 0.05–0.43%) |
| cart | 1,031 | 737 | 648 | 11 | 8 (30 KM) | 1.23% (0.59–2.32%) |
| after the meal | 58 | 58 | 53 | 0 | 0 | — |
| running tab | 632 | 75 | 71 | 0 | 0 | — |

The dish page converts a seventh as often as the cart per sighting (Fisher
exact p = 0.0015; Jeffreys intervals above), and 2.9 times as many sightings
go to it. Most of its cards were house pairings such as "Avocado on Toast /
Malt Brownie / Apple Pie / … → Cappuccino", 10–20 sightings each, 0 taken:
coffee already follows 37–64% of mains (morning 64%, lunch 62%, afternoon
43%, evening 37%) and a drink 88–94% of food visits, and Cappuccino is the
top seller (43 in 30 days). After the meal the card was "Any order →
Tiramisu with Espresso Coffee Shot" (priority 80, 15 shown, 0 taken;
Tiramisu is 0.5% of desserts sold) and "Any order → Espresso"; in the cart
"Cortado → Butter Croissant" (the croissant: 1,269 views, 0 orders in 30
days). What converted: San Sebastian Cheesecake → Espresso 2 of 7, Double
Espresso → San Sebastian Cheesecake 1 of 8, Chocolate Bomb → Cappuccino 1
of 12, Espresso → Dubai Chocolate Cup 1 of 5, Original Burger → Regular
Fries 1 of 11. Attributed revenue (paid takes) was at most 66 KM, 0.6% of
11,214.50 KM net: an upper bound, not an effect.

### Why no always-on check was running (diagnosis from the code)

Measuring was switched **off on purpose** when the migration was applied. The
file's default is `reco_auto_holdout_pct = 10`, but the runner Lovable applied
on 17 Nov (`drizzle/migrations/0014_apply_verified_reco_always_measured_runner.sql`)
ends with `UPDATE public.restaurant_settings SET reco_auto_holdout_pct = 0
WHERE reco_auto_holdout_pct <> 0;`, and `docs/lovable-migration-prompt.md`
("Done", 17 Nov) records both restaurants at 0, no experiment open, the job
`lasoul-reco-measuring` active, and "measuring is **off** until an admin
presses **Measure with 1 table in 10**". Nobody has. Nothing is broken:
`reco_keep_measuring()` (the cron job, every 15 minutes) does nothing for a
restaurant at 0.

How to confirm from the admin: Reports → What the app earned → "Are
suggestions earning?". At 0 it says "Not measured. No tables are kept without
suggestions…" (at 10 with no check yet it says "Not measured yet… starts by
itself within a quarter of an hour"; the words the lead read are the first).
Ordering & service → Advanced "Holdout 0%" is the manual experiment's
setting, a different knob: it stays 0 under the always-on check.

Also possible, and ruled out by the card text: a manager pressed Stop (sets
the always-on percentage to 0, on purpose, §13), or `recommendations_enabled`
is false.

**The single safest action:** press **Measure with 1 table in 10** on that
card, once per restaurant (it applies to the restaurant being looked at). It
calls `set_reco_auto_holdout(10)`, which opens the check at once. Equivalent
SQL for Lovable, if a button is not wanted:

```sql
UPDATE public.restaurant_settings SET reco_auto_holdout_pct = 10
 WHERE venue_id = '<La Soul venue id>';   -- the job opens the check within 15 minutes
-- confirm:
SELECT venue_id, name, policy_version, holdout_pct, auto, started_at
  FROM public.experiments WHERE ended_at IS NULL;
```

Order: apply `20261121100000_reco_earn.sql` first, then press Measure; if the
button is pressed first the check simply restarts under `v3-earn` within a
quarter of an hour (§13), losing a day or two.

**What it can and cannot tell.** At about 18 orders a day a 10% holdout gives
about 1.8 tables a day, so "30 tables a side and a week" (the card's minimum)
takes about 17 days, and an interval narrow enough to see a 0.5 KM per-table
effect needs thousands of tables. Expect "no clear difference" for months; the
check can reveal a large loss or gain, not a 1% one. For the first month a
20% holdout (`set_reco_auto_holdout(20)`, 3.6 tables a day) reaches the
minimum in 8 days. It costs next to nothing at this volume: all suggestions
together paid at most 66 KM in 28 days (about 17 KM a week), so keeping a
fifth of the tables aside forgoes about 3 KM of revenue a week (§15's 61 KM
a week is the simulator's 36 tables a day).

### What changed

1. **What a take displaces.** `reco_attach_rates` (rebuilt with menu
   intelligence, 56 days, per restaurant, daypart and kind of thing): the
   share of food visits that order it, the share of visits whose first order
   lacked it that ordered it later, and the average margin of what they
   ordered of that kind (lines that came from a taken suggestion left out).
   A take at a table that would have ordered that kind of thing anyway swaps
   one dish for another and adds only the difference in margin. So expected
   profit, p(taken) × margin, becomes p(taken) × (margin − displaced margin),
   floored at a twentieth of the margin (`reco_displaced_cm`). Displaced
   margin = (share of takes that come from such tables, 2 o / (1 + o)) × (what
   they would have ordered, shrunk to the all-day figure with 30
   pseudo-visits), divided by the quantity offered (for "one each" only the
   first portion displaces anything); o is the share that orders it anyway,
   shrunk the same way, read at the visit level on the dish page, from "later"
   after the meal, and halfway on the cart and tab. The 2 assumes guests who
   would order it anyway accept twice as readily as the rest: a prior (the
   simulator uses the same), not a measurement. The statistics reviewer's
   point, kept: counting a take as worth `1 − o` of its margin overstates new
   money (0.60 against 0.43 at o = 0.4). A dearer drink for a table that
   orders a cola anyway still adds the difference; the same cola adds nothing;
   a dish nobody orders anyway keeps all of its margin. The curated and
   observed priors (how likely a guest is to take it) are not scaled.
   `reco_attach_factor` (0.05 to 1: new money × the daypart's taste) remains
   only for the dish page's question about fillers (below).

   **A first design failed the simulator and was replaced.** It multiplied the
   whole score by (1 − o) / (1 + o) × taste. In the simulator (§15) that earned
   12.7% less than today's ranker (6 seeds; with its factor switched off,
   −3.8% on four seeds, so the factor was the loss: ablations below), because it discounted trade-ups as if
   the displaced dish earned nothing, and because shrinking the evidence-based
   part of the score while leaving exploration at full size let exploration
   noise decide among the discounted. Scaling exploration too was worse (−22%),
   a half-strength factor even with today's ranker. The margin-difference form
   above is what the simulator's own economics say it should be.
2. **Failing pairs give way.** `reco_pair_weak`: Jeffreys posterior
   Beta(s + ½, n − s + ½); Weak when P(rate ≥ 4%) < 5% after 40 sightings.
   0 taken: 47 sightings; 1: 96; 2: 137; 3: 174. The first design (6%, 90%,
   20 sightings) was reviewed with an exact calculation of repeated looks
   (every refresh) over eight weeks at 15 sightings a week: a pair that truly
   converts at 6% would have been demoted 37% of the time, one at 10% 11.5%,
   and a demoted pair at ×0.25 gets no sightings to earn its way back. At
   4% / 95% / 40: 6.2% and 0.7%, while a pair truly at 0.2% is demoted 99%
   of the time and one at 1% 80%. The pooled dish rule was buried by the
   same review: counting a dish's pooled record against a good pair of it
   demotes a true-10% pair 72% of the time before its first take, so the
   dish's record is taken from the *other* sources only, and the pair needs 0
   takes in at least 15 of its own sightings (`reco_pair_demoted`; 21% at
   true 10% and 3.5% at 20% on the review's numbers, before the 4% / 95%
   change). The admin's Weak/Working/Strong/Learning column uses the same
   test (Working: ≥ 80% sure of 4%; Strong: ≥ 80% sure of 10%). Retirement is
   unchanged (the old rule's normal approximation retires slightly early; the
   reviewer suggested the exact beta bound, left for a later change).
3. **The dish page offers a true complement or nothing** (co-purchase, learned,
   or a non-Weak house pairing; filler only where the factor is ≥ 0.5, which
   with no record is always), with one view in seven skipping the rule so the
   page keeps learning. 4. **After the meal** it picks for the table (rules
   for a dish or section need it on the table, "any order" counts half, the
   daypart's desserts and coffees join) and sits directly under the total with
   the headline "Something to finish with?". 5. The `+ o`, the 4% / 95% and
   the 1-in-7 are priors and settings of this design, not facts about La
   Soul; the simulator (§15) is the check that they do not lose, and the
   always-on card is the check that they earn.

What this does to the numbers the owner sees: attributed suggestion revenue
(paid takes) will fall, because the dish page offers less and discounted
items are offered less. That is intended; "Are suggestions earning?" (margin
against tables kept without suggestions) is the figure that decides, and
until it has an answer the paid-take number is not evidence of anything.

### Result in the simulator (§15, world `live`)

28 days × 36 tables a day on La Soul's real menu, paired by seed (same tables,
same luck). "Added" is what the tables kept in all, less what they would have
kept with no suggestions: the figure that decides, not paid takes.

| ranker | added margin per 1,008 tables | vs today's (v3) | seeds ahead |
| --- | --- | --- | --- |
| v3 (today) | 1,828 KM | — | — |
| first design (a factor on the whole score) | 1,596 KM | **−12.7%** (se 117) | 1 of 6 |
| **v3-earn (this migration)** | **2,086 KM** | **+14.1%** (se 107) | **5 of 6** |
| v3-earn, weak-pair demotion switched off | 2,138 KM (4 seeds) | +7.7% (se 206) | 2 of 4 |

By place, v3-earn against v3: after the meal +19.5% (837 → 1,000 KM), cart
+10.8%, dish page +10.7% on 15% fewer takes. Ablations of the first design
(4 seeds): with its factor off −3.8%, with weak-pair demotion off −19.6%, with
both off −0.1%: the factor was the loss, the rest was neutral. Variants of the
first design: scaling exploration with it −22.0%, a half-strength factor
+1.7% (noise): the more it discounted, the worse.

Two checks that the result does not rest on one assumption:

- **At La Soul's live take rates** (probabilities × 0.08: cart about 1.2% of
  sightings, dish page 0.16%), where a month holds a handful of takes, the
  noise-free expected added margin is +11.1% (144 against 130 KM per 1,008
  tables; se 8.7, ahead on 4 of 6 seeds): the same direction, not
  significant. At that volume the realised takes are too few to tell any two
  rankers apart; what is shown (the expected value) is what differs.
- **In a world where the premise is false** (the `tourists` world: guests who
  would order a drink anyway never swap, so discounting them is wrong by
  construction; 3 seeds) v3-earn kept 6,087 KM against v3's 6,076 (+0.2%):
  no loss where the discount has nothing to find.

What the simulator is not: its tastes are assumptions (base rates by kind and
place, a random appeal per dish, price sensitivity, a language taste; guests
who would order the kind anyway take a card twice as readily and swap), set
to the live attach figures but not fitted to guests. It says how rankers
behave when that world is true, not that it is. The always-on check (above)
is the only test against real guests, and at this traffic it will take months
to say anything but "no clear difference" unless the effect is large.

### Recommended live admin changes (a proposal for the owner's OK; none made)

Rule names as the admin shows them (Ordering & service → Suggestions); the
engine marks failing pairs Weak by itself, so switching off is quicker, not
required. Figures are the lead's, 21 Nov 2026.

| Change | Rule | Why (figure) |
| --- | --- | --- |
| Switch off | every "→ Cappuccino" on the dish page: Breakfast → Cappuccino (house 85), Desserts → Cappuccino (75), and per dish (Avocado on Toast, Malt Brownie, Apple Pie, Banana Pudding, Breakfast Platter, Creme Brulee, Churros) | 10–20 sightings each, 0 taken; coffee follows 37–64% of mains; Cappuccino is already the top seller (43 in 30 days) |
| Switch off | After the meal: Any order → Tiramisu with Espresso Coffee Shot (80) | 15 shown, 0 taken; a menu-engineering "dog", 0.5% of desserts |
| Lower to 40 or off | After the meal: Any order → Espresso (70) | coffee already follows 37–64% of mains (morning 64, lunch 62, afternoon 43, evening 37) |
| Switch off | Coffee, Filter Coffee, Iced Coffee, Hot Drinks, Tea → Butter Croissant (65–80), incl. Cortado → Butter Croissant | the croissant: 1,269 views, 0 orders in 30 days |
| Raise to 90 | San Sebastian Cheesecake → Espresso, and Espresso / Double Espresso → San Sebastian Cheesecake | 2 of 7 and 1 of 8 converted; 6 real orders together, lift 5.2 |
| Raise to 80 | Dubai Chocolate Cup → Espresso and Espresso → Dubai Chocolate Cup | 1 of 5 converted; 6 real orders, lift 4.5 |
| Keep, set 70 | Chocolate Bomb → Cappuccino | the one Cappuccino pair that converted (1 of 12) |
| Add, 85 | Classic Crispy Chicken Burger → Regular Fries | 5 real orders, lift 5.4; Original Burger → Regular Fries converted 1 of 11 |
| Add, 70 | Classic Crispy Chicken Burger → Coca-Cola Zero | 7 real orders, lift 5.7 (the strongest pair found) |
| Add, 70 | Commando Fries → Coca-Cola Zero | 5 real orders, lift 6.1 |
| Add, 75 | After the meal: Any order → Malt Brownie with Ice Cream; keep Lava Cake (70) | sold 32 and 31 in 30 days; lunch dessert attach is 19% against 37% in the evening: the room is at lunch |
| Watch | Malt Brownie → Lava Cake | 5 real orders, lift 3.5, but two desserts for one table |
| Do | Enter food cost for the top sellers (Cappuccino 43, Cortado 39, Espresso 35, Malt Brownie 32, Lava Cake 31, Coca-Cola 31, Coke Zero 28, Sparkling Water 25) | 0 of 165 dishes costed: expected profit and the displaced margin both use a typical cost share until then |
| Keep | exploration 15, weights 40/25/25/10, `after_meal_prompt_minutes` 8 | exploration is worth about 15% of suggestion margin (§15); no data on when guests finish |

Not done, outside this task: after the meal only 58 table-visits reached the
card in 28 days (against 501 orders) because it lives on the running tab,
which guests rarely reopen; a quiet "Something to finish with?" line on the
menu page once `after_meal_moment` is true would reach more of them
(GuestMenu.tsx is Claude 3's).
