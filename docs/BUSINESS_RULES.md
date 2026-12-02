# Business rules

Everything here is implemented in `services/fieldwork/src/calculations.js` (pure functions),
configured in `src/rules.js` (rules version `phase0-provisional-1`) and covered by unit tests.

> **Status of these rules.** The arithmetic is deterministic and tested. The **thresholds and several
> definitions are provisional**: sensible starting values chosen for the synthetic demo. They are not
> market research industry standards and must be confirmed by the product owner. Open questions are
> listed at the end.

## Conventions

- `null` means unknown or not applicable. It is never converted to zero.
- Counts are whole respondents. Rates and paces are rounded half-up to 1 decimal place for display;
  projections use the unrounded pace and are rounded **down** to whole completes.
- "Now" is the reference time: the dataset's `referenceTime` by default, the system clock when
  `QUOTAPILOT_CLOCK=system`.
- Time is UTC. A day is 24 hours. No working-day or weekend adjustment is made.

## Observed figures

| Metric | Rule | Edge cases |
|---|---|---|
| Net valid completes | `max(gross − rejected, 0)` | Never negative. A snapshot with rejected > gross is refused when the data is loaded (`DATA_INVALID`) rather than silently corrected. Unknown if either input is missing |
| Remaining sample | `max(target − net, 0)` | Never negative |
| Over-delivery | `max(net − target, 0)` | |
| Completion % | `net / target × 100` | Can exceed 100. Target must be a positive integer |
| Rejection rate % | `rejected / gross × 100` | `null` when gross is 0 (no division by zero) |
| LOI ratio | `median LOI / expected LOI` | `null` when LOI is not reported |
| Change between snapshots | `net(now) − net(previous)` | **Can be negative.** A quality review can remove more completes than fieldwork added. It is shown as observed; positive delivery is never invented |

## Time and pace

| Metric | Rule |
|---|---|
| Remaining time | `deadline − now`, in hours and days. `deadlinePassed` when ≤ 0 |
| Required pace | `remaining ÷ remaining days`, net valid completes per day. `0` when nothing remains; `null` when the deadline has passed |
| Recent observed net pace | Change in net valid completes between the latest snapshot and the **earliest snapshot inside the 72-hour window ending at the latest snapshot**, divided by the elapsed time. If no earlier snapshot falls inside the window, the previous snapshot is used and the basis is reported as `PREVIOUS_SNAPSHOT_OUTSIDE_WINDOW`. Fewer than two snapshots → `null` (`INSUFFICIENT_SNAPSHOTS`) |

The pace window ends at the **latest snapshot**, not at "now", so a gap in reporting does not dilute
the pace. Both the required pace and the projection run from **now** to the deadline, so a projected
shortfall appears exactly when the observed pace is below the required pace.

## Baseline projection (illustrative)

```
projected net at deadline = floor(net valid at latest snapshot + observed pace × remaining days), never below 0
projected shortfall       = max(target − projected net, 0)
```

It is labelled everywhere as an **illustrative constant-pace estimate, not a forecast or guarantee**.
Assumptions returned with every projection: the recent pace continues unchanged; only completes in the
latest snapshot are counted; quota structure, vendor capacity and future rejections are not modelled.

No projection is produced when it would mislead:

| Situation | `projection.kind` |
|---|---|
| No snapshots, fewer than two snapshots, or stale data | `NOT_AVAILABLE` |
| Soft launch (deliberately limited volume) or closed fieldwork | `NOT_APPLICABLE` |

## Data freshness

Age of the latest snapshot at the reference time.

| Status | Rule (provisional thresholds) |
|---|---|
| `FRESH` | age ≤ 24 h |
| `AGING` | 24 h < age ≤ 48 h |
| `STALE` | age > 48 h |
| `NO_DATA` | no snapshot |
| `NOT_APPLICABLE` | fieldwork closed |

## Incidence (provisional candidate definition)

```
candidate incidence = gross completes ÷ (gross completes + terminates) × 100      "Candidate A"
```

Over-quotas and dropouts are excluded. Reported cumulatively and for the recent pace window, and
compared with the expected incidence from registration. Marked `provisional: true` in every response
and in the UI. The correct denominator is an open business question (below).

## Quota (provisional, single dimension)

Each project may carry **one** quota dimension. For each cell: completion % = cell net valid ÷ cell
target; lag = overall completion % − cell completion %, in percentage points. Cells of different
dimensions are never summed, because one respondent belongs to a cell in every dimension. Nested and
interlocking quotas are not modelled.

## Risk classification

Transparent rules, not a score. Every rule that fires is returned as a reason with a code, a severity
and a plain-language message; the risk level is derived from them.

Evaluated in this order:

1. **Fieldwork closed** → `COMPLETED`. Delivery rules are not applied. (If it closed below target, that is stated.)
2. **No snapshot** → `INSUFFICIENT_DATA`.
3. **Stale data** → `INSUFFICIENT_DATA`. The project is never rated on track from old data. A passed deadline is still reported.
4. **Signals observed in the data** (soft launch and full launch):

   | Reason | Fires when | Severity |
   |---|---|---|
   | `HIGH_REJECTION_RATE` | rejection rate ≥ 10% and gross ≥ 30 | At risk |
   | `ELEVATED_REJECTION_RATE` | rejection rate ≥ 5% and gross ≥ 30 | Watch |
   | `INCIDENCE_WELL_BELOW_EXPECTED` | recent incidence < 60% of expected, ≥ 50 screened | At risk (provisional) |
   | `INCIDENCE_BELOW_EXPECTED` | recent incidence < 80% of expected, ≥ 50 screened | Watch (provisional) |
   | `LOI_ABOVE_EXPECTED` | median LOI > 125% of expected | Watch (provisional) |
   | `QUOTA_CELL_FAR_BEHIND` | worst cell ≥ 40 points behind overall completion | At risk (provisional) |
   | `QUOTA_CELL_LAGGING` | worst cell ≥ 20 points behind | Watch (provisional) |
   | `DATA_AGING` | freshness is `AGING` | Watch |

5. **Soft launch** → `SOFT_LAUNCH_REVIEW`. Signals above are listed; pace rules are not applied to a deliberately limited launch.
6. **Delivery rules** (full launch):

   | Reason | Fires when | Severity |
   |---|---|---|
   | `TARGET_REACHED` | nothing remains | Info |
   | `DEADLINE_PASSED` | deadline passed with sample outstanding | Critical |
   | `PACE_UNAVAILABLE` | fewer than two snapshots | → `INSUFFICIENT_DATA` |
   | `NO_NET_PROGRESS` | observed pace ≤ 0 with sample outstanding | Critical |
   | `PROJECTED_SHORTFALL_MAJOR` | projected shortfall ≥ 10% of target | Critical |
   | `PROJECTED_SHORTFALL` | any smaller projected shortfall | At risk |

7. **Level** = highest severity among the reasons: Critical → `CRITICAL`, At risk → `AT_RISK`, Watch →
   `WATCH`, otherwise `ON_TRACK` (with `PACE_SUFFICIENT` stating the pace that justified it).

Display priority: Critical, At risk, Insufficient data, Soft launch review, Watch, On track, Completed;
then nearest deadline. "Needs attention" = Critical + At risk + Insufficient data.

The messages state observations ("rejection rate is 20.4% of gross completes"). They do not claim causes.

## Worked example (QP-2602, asserted by the tests)

Target 800. Latest snapshot: gross 492, rejected 17 → net 475, remaining 325, completion 59.4%.
Deadline in 56 h (2.33 days) → required pace 139.3/day. Net change over the 72-hour window: +121 →
observed pace 40.3/day. Projection: floor(475 + 40.33 × 2.33) = 569 → shortfall 231 (28.9% of target)
→ `PROJECTED_SHORTFALL_MAJOR` → **Critical**.

## Open business questions (unresolved)

| # | Question | Current provisional choice |
|---|---|---|
| 1 | **Incidence denominator.** Do over-quotas count as qualified? Are dropouts included? Is it measured on starts or screener completes? | Candidate A: completes ÷ (completes + terminates) |
| 2 | **Risk thresholds.** Rejection 5% / 10%, incidence 80% / 60%, LOI 125%, quota lag 20 / 40 points, shortfall 10% of target | Starting values for the demo |
| 3 | **Freshness thresholds.** Should they depend on fieldwork length or time to deadline? | 24 h / 48 h for all projects |
| 4 | **Pace window.** 72 hours for every project? Should weekdays, weekends and time of day be weighted? | 72 h, calendar time |
| 5 | **Quota hierarchy.** Multiple dimensions, nested and interlocking cells, soft versus hard quotas, minimum versus maximum cells | One flat dimension |
| 6 | **Rejections.** When is a rejection "confirmed"? Are replacements tracked? Should expected future rejections reduce the projection? | Cumulative confirmed count from the snapshot; not projected |
| 7 | **Vendor capacity.** Remaining supplier capacity is not modelled, so the projection can be optimistic or pessimistic | Not modelled |
| 8 | **Soft launch.** What are the go / no-go criteria for full launch? | Review state listing observed signals only |
| 9 | **Over-delivery.** Is exceeding the target acceptable, and by how much? | Reported, not rated |
| 10 | **Deadline.** Is it the fieldwork close or the client delivery date; which time zone? | Fieldwork close, UTC |
| 11 | **Portfolio totals.** Should stale projects be included in net valid and outstanding totals? | Included at last known values, with a count of stale projects shown |
| 12 | **Minimum volumes.** 30 gross completes and 50 screened before a rate is used for risk | Starting values |
