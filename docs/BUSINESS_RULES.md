# Business rules

The calculations are pure functions in `services/fieldwork/src/calculations.js`, configured in
`src/rules.js` (rules version `phase1-provisional-1`) and assembled into payloads in
`src/performance.js`. The rules for accepting data are in `src/model.js` (validation) and
`src/ingest.js` (registration, snapshots, CSV import, soft launch review, stage changes). All of it is
covered by the unit tests in `services/fieldwork/tests/`.

> **Status of these rules.** The arithmetic is deterministic and tested. The **thresholds and several
> definitions are provisional**: working values chosen for the synthetic demo. They are product
> settings, not market research industry standards, and the minimum-volume thresholds are
> configurable heuristics, not statistically validated limits. The product owner approved them as
> product defaults on 3 December 2026; the decisions are listed at the end.

QuotaPilot AI monitors surveys that are already in fieldwork. Nothing here scripts, hosts, creates or
launches a survey: "registering a project" only starts monitoring it, and recording a stage change or
a soft launch decision records what happened elsewhere.

## Conventions

- `null` means unknown or not applicable. It is never converted to zero. In an input, an empty value
  means "not provided" and `0` means zero. The UI shows `—`, "Not reported", "Not tracked" or
  "Not provided" for unknown values.
- Counts are whole respondents and are **cumulative since fieldwork start**. Two observations are
  never added together, and observations of different grains (project, quota cell, vendor, vendor by
  quota cell) are never added together.
- Rates and paces are rounded half-up to 1 decimal place; ratios to expected values are rounded to
  2 decimal places. Projections use the unrounded pace and are rounded **down** to whole completes.
- Time is stored in UTC. A day is 24 hours. No working-day or weekend adjustment is made.
- Observed figures and projections are returned in separate objects and labelled separately.
- All data is synthetic and is labelled as such in every response (`meta.synthetic`).

## Runtime modes and clocks

The runtime mode (`QUOTAPILOT_MODE`) decides both the data store and the reference time ("now").
Unset means `demo`. Any other value than the three below is refused (`MODE_INVALID`).

| Mode | Data store | Reference time | `meta.clockMode` |
|---|---|---|---|
| `demo` | Synthetic demo workspace | Fixed: the dataset's `referenceTime` (`2026-12-03T09:00:00Z` in the seed), so the demo always tells the same story | `DEMO_REFERENCE_TIME` |
| `test` | Isolated, marked test store | Deterministic: `QUOTAPILOT_TEST_NOW` when injected, otherwise the dataset's `referenceTime` | `TEST_CLOCK` |
| `operational` | Operational store | The real system clock | `SYSTEM` |

Every response states the mode, the store kind, the clock mode and the reference time in `meta`.

Every observation carries two times, and they are never mixed:

| Time | Meaning | Clock |
|---|---|---|
| `snapshotAt` (project snapshots), `observedAt` (quota and vendor observations) | When the **source** observed the counts | Given by the operator or the file. All calculations use this time: order, pace, freshness |
| `recordedAt` | When **this service** stored the record | Always the real system clock, in every mode. Grant expiry also uses the real system clock |

Timestamp rules:

- ISO 8601 in UTC, ending in `Z`, with optional milliseconds (`2026-12-03T09:00:00Z`). Anything else
  is refused (`INVALID_TIMESTAMP`).
- A timestamp must be a real date and time. 30 February is refused; it is not rolled forward to
  2 March.
- Each project has a time zone: `UTC` or an IANA name such as `Europe/London`. The name is checked
  against a fixed list in `src/timezones.js`, because the Gateway's embedded Node.js runtime cannot
  resolve IANA zones through `Intl`, and a registration must be valid or invalid in the same way
  everywhere. The backend never converts a time with it. The web app uses it only to display a time
  in the project's zone.
- **Future tolerance.** An observation time, a stage change time or a commitment's `updatedAt` may be
  at most 5 minutes later than the reference time (`IN_THE_FUTURE`). In demo mode the clock is fixed,
  so a time after 09:05 UTC on 3 December 2026 is refused there.

## Fieldwork stages and soft launch

Stages, in order: `SOFT_LAUNCH`, `FULL_LAUNCH`, `COMPLETED`.

**Registration** (start monitoring):

| Rule | Refusal code |
|---|---|
| Only a survey in soft launch or full launch can be registered | `NOT_IN_FIELDWORK` |
| The fieldwork start must not be later than the reference time (plus tolerance) | `NOT_IN_FIELDWORK` |
| The deadline is after the start; full launch is not before the start or after the deadline; client delivery is not before the deadline | `INVALID_ORDER` |
| A project in soft launch has no full-launch time | `INCONSISTENT_STAGE` |
| A full-launch time must already have happened | `IN_THE_FUTURE` |
| A project ID that is already registered with different details | `DUPLICATE_PROJECT` |

Registration warnings (accepted, but stated): `FULL_LAUNCH_TIME_UNKNOWN` (full launch without a
full-launch time, so pace uses every snapshot), `DEADLINE_PASSED`, `FINANCIALS_UNKNOWN` (no CPI or
budget; they stay unknown and monitoring does not need them).

**Stage changes** (`updateFieldworkStage`) record that the stage moved in the survey platform. They
do not make it move.

| Rule | Code |
|---|---|
| A stage only moves forward: soft launch to full launch or completed, full launch to completed | `INVALID_TRANSITION` |
| The change cannot be dated before the fieldwork start | `BEFORE_FIELDWORK_START` |
| The change cannot be dated before the start of the current stage | `OUT_OF_ORDER` |
| The change cannot be dated in the future | `IN_THE_FUTURE` |
| A completion cannot be dated before the latest current snapshot | `BEFORE_LATEST_OBSERVATION` |
| A full launch dated after the fieldwork deadline is accepted with a warning | `AFTER_DEADLINE` (warning) |

A full launch sets `fullLaunchAt`, a completion sets `closedAt`, and every change is appended to the
project's `stageHistory`.

**What the stage changes in the calculations:**

| Stage | Pace scope | Projection | Risk |
|---|---|---|---|
| Soft launch | `ALL_OBSERVATIONS` | None (`NOT_APPLICABLE`): traffic is deliberately limited | `SOFT_LAUNCH_REVIEW`; observed signals are listed, delivery rules are not applied |
| Full launch | `FULL_LAUNCH_ONLY` when a full-launch time is known: snapshots before it are left out, so soft launch volume never dilutes the pace. `ALL_OBSERVATIONS` when it is not known | Baseline constant-pace estimate | All rules |
| Completed | As full launch | None (`NOT_APPLICABLE`) | `COMPLETED`; delivery rules are not applied |

**Soft launch review.** While a project is in soft launch, the backend returns rule-based findings
from the latest current snapshot. They are evidence for a person's decision; they never make it.

| Finding | Status values | Rule |
|---|---|---|
| `INCIDENCE` | `WITHIN_EXPECTATION`, `ATTENTION`, `LOW_VOLUME`, `INFORMATION`, `UNKNOWN` | Cumulative incidence under the project's policy against the expected incidence. `ATTENTION` below 80% of expected; `LOW_VOLUME` when fewer than 50 are in the denominator. When only a source-reported rate exists it is `ATTENTION` or `INFORMATION`, and the missing counts are stated |
| `LOI` | `WITHIN_EXPECTATION`, `ATTENTION`, `UNKNOWN` | `ATTENTION` when the median LOI is above 125% of expected |
| `QUALITY` | `WITHIN_EXPECTATION`, `ATTENTION`, `LOW_VOLUME`, `UNKNOWN` | `ATTENTION` when confirmed rejections are 5% of gross completes or more; `LOW_VOLUME` below 30 gross completes |
| `SAMPLE` | `INFORMATION`, `UNKNOWN` | The gross completes observed during soft launch |

The percentages and volumes above are the provisional thresholds, including any override of the project.

A person records a decision with `recordSoftLaunchReview`: `GO`, `HOLD` or `REVIEW_REQUIRED`, with a
required reason. The review stores the decision, the reason, who decided (taken from the verified
grant, never from the payload), when, the snapshot it was based on, the metrics and findings at that
moment and the rules version. A review:

- is accepted only while the project is in soft launch (`NOT_IN_SOFT_LAUNCH`);
- does **not** change the fieldwork stage and touches no survey or sample platform. Moving to full
  launch is a separate stage change, recorded after it has happened;
- is always a new record. Recording the same decision twice stores two reviews.

## Observed figures

Taken from the latest **current** (not superseded) project snapshot.

| Metric | Rule | Edge cases |
|---|---|---|
| Net valid completes | `max(gross − confirmed rejected, 0)` | Never negative. A snapshot with rejected > gross is refused (`EXCEEDS_GROSS`). Unknown if either input is missing |
| Remaining (outstanding) sample | `max(target − net, 0)` | Never negative |
| Over-delivery | `max(net − target, 0)` | See "Over-delivery" |
| Completion % | `net / target × 100` | Can exceed 100. Target must be a positive integer |
| Rejection rate % | `confirmed rejected / gross × 100` | `null` when gross is 0 (no division by zero) |
| Conversion rate % | `gross completes / starts × 100` | A different measure from incidence. `null` when starts are 0 or not reported |
| LOI ratio | `median LOI / expected LOI` | `null` when LOI is not reported |
| In progress | `max(starts − gross − terminates − over-quotas − dropouts − technical failures, 0)` (`calculations.inProgressPosition`) | Exact (`inProgress`) only when starts, gross completes, terminates, over-quotas, dropouts **and** technical failures were all reported. Otherwise the exact figure is `null`, and an upper bound is given instead (`inProgressUpperBound`: starts minus the outcomes that were reported), with the missing counts named (`inProgressUnreported`). No bound is given when starts or gross completes are unknown. A missing count is never taken as zero; a reported zero is a real zero. The seed reports no technical-failure counts, so every seeded snapshot has an upper bound and no exact figure |
| Change between snapshots | `net(now) − net(previous)` | **Can be negative.** A quality review can remove more completes than fieldwork added. It is shown as observed; positive delivery is never invented. Superseded snapshots are listed in the history but take no part in the changes |

Optional counts (starts, pending review, screening terminates, over-quotas, qualified over-quotas,
dropouts, technical failures, median LOI, source-reported incidence) stay `null` when the source did
not report them.

## Quality: confirmed rejections, pending review and replacement

| Figure | Rule |
|---|---|
| Confirmed rejections | `rejectedCompletes`: gross completes **confirmed** as rejected by quality review. Cumulative. Deducted from net valid |
| Pending review | `pendingReviewCompletes`: completes waiting for a quality decision. Reported separately and **not deducted**. It may fall between snapshots as reviews are resolved, and it cannot exceed gross minus confirmed rejections (`EXCEEDS_UNREVIEWED`) |
| Replacement requirement | `min(confirmed rejected, outstanding sample)`: the confirmed rejections that still have to be replaced to reach the target. It is **part of** the outstanding sample, never added to it |
| Outstanding not yet delivered | `outstanding sample − replacement requirement` |
| Net valid if all pending were rejected | `max(net − pending, 0)`. Context only, not a prediction. `null` when pending review is not reported |

The rejection rate is graded for risk only from 30 gross completes (provisional). Below that it is
shown, and a rate at or above the watch threshold is listed as information
(`REJECTION_RATE_BELOW_MINIMUM_VOLUME`).

## Over-delivery

Each project has an over-delivery tolerance, as a percentage of the target sample (provisional
default 5%, set per project with `overDeliveryTolerancePct`).

```
allowed maximum        = floor(target × (1 + tolerance / 100))
excess beyond tolerance = max(net valid − allowed maximum, 0)
```

Observed completes above the target are kept and shown. Delivery beyond the allowed maximum is
flagged (`OVER_DELIVERY_BEYOND_TOLERANCE`: Watch during fieldwork, information once fieldwork is
closed). Nothing is discarded or capped.

## Time and pace

| Metric | Rule |
|---|---|
| Remaining time | `deadline − now`, in hours and days, never negative. `deadlinePassed` when ≤ 0. The deadline is the **fieldwork closure** deadline |
| Elapsed share | `(now − start) / (deadline − start) × 100`, limited to 0 to 100 |
| Client delivery | `clientDeliveryAt` is optional and tracked separately (remaining days, passed or not). No risk rule uses it |
| Required pace | `remaining ÷ remaining days`, net valid completes per day. `0` when nothing remains; `null` when the deadline has passed or fieldwork is closed |
| Recent observed net pace | Change in net valid completes between the latest snapshot and the **earliest snapshot inside the 72-hour window ending at the latest snapshot**, divided by the actual elapsed time. Only current snapshots inside the pace scope are used |

Pace `basis`:

| Basis | Meaning |
|---|---|
| `LOOKBACK_WINDOW` | An earlier snapshot inside the window was used |
| `PREVIOUS_SNAPSHOT_OUTSIDE_WINDOW` | No earlier snapshot is inside the window, so the previous snapshot was used |
| `INSUFFICIENT_SNAPSHOTS` | Fewer than two snapshots: no pace |
| `INSUFFICIENT_SNAPSHOTS_SINCE_FULL_LAUNCH` | Fewer than two snapshots since full launch, after earlier ones were left out: no pace |
| `MISSING_COMPLETES` | Net valid completes are unknown at one end: no pace |

The pace window ends at the **latest snapshot**, not at "now", so a gap in reporting does not dilute
the pace. Snapshot intervals may be irregular. Both the required pace and the projection run from
**now** to the deadline, so a projected shortfall appears exactly when the observed pace is below the
required pace. The window length (72 hours, provisional) can be overridden per project.

## Baseline projection (illustrative)

```
projected net at deadline = floor(net valid at latest snapshot + observed pace × remaining days), never below 0
projected shortfall       = max(target − projected net, 0)
```

It is labelled everywhere as an **illustrative constant-pace estimate, not a forecast or guarantee**.
Assumptions returned with every projection: the recent pace continues unchanged; only completes in the
latest snapshot are counted; quota structure, vendor capacity and future rejections are not modelled.
The projection is not capped at the target.

No projection is produced when it would mislead:

| Situation | `projection.kind` | Figures |
|---|---|---|
| No snapshot, or stale data | `NOT_AVAILABLE` | `null` |
| Soft launch (deliberately limited volume) or closed fieldwork | `NOT_APPLICABLE` | `null` |
| Full launch with current data but no observable pace (fewer than two snapshots in scope) | `BASELINE_CONSTANT_PACE` | `null`; the risk level is `INSUFFICIENT_DATA` unless the target is already reached or the deadline has passed |

## Data freshness

Age of the latest current snapshot's `snapshotAt` at the reference time, against the project's
**expected update interval** (provisional default 24 hours; set per project with
`expectedUpdateIntervalHours`, from 0.25 to 336 hours).

| Status | Rule |
|---|---|
| `FRESH` | age ≤ interval |
| `OVERDUE` | interval < age ≤ 2 × interval: an update was expected and has not arrived |
| `STALE` | age > 2 × interval |
| `NO_DATA` | no snapshot |
| `NOT_APPLICABLE` | fieldwork closed |

The stale multiplier (2, provisional) is the same for every project. Freshness uses the time the
source observed the counts, not the time they were recorded here. A project is never rated on track
from stale or missing data.

## Incidence (two provisional candidate policies)

Each project uses one incidence policy, chosen at registration (default Policy A).

```
Policy A = completes ÷ (completes + screening terminates) × 100
Policy B = (completes + qualified over-quotas) ÷ (completes + qualified over-quotas + screening terminates) × 100
```

- "Completes" are gross completes. Dropouts, technical failures and quality failures are on neither
  side under both policies. Under Policy A over-quotas are excluded as well.
- Policy B is valid only when the **source establishes** that the over-quota respondents had
  qualified (`qualifiedOverQuotas`). An unclassified over-quota count is not a substitute: without
  it the result is unknown (`QUALIFIED_OVER_QUOTAS_NOT_ESTABLISHED`). It does not fall back to Policy A.
- Incidence is not completes ÷ starts. That is the conversion rate, reported separately.
- A missing count is never invented: the result is `null` with a reason
  (`COMPLETES_NOT_REPORTED`, `SCREENING_TERMINATES_NOT_REPORTED`, `NOBODY_SCREENED`).

Reported figures: the cumulative incidence at the latest snapshot, and the **recent** incidence over
the same window as the observed pace (the change in each count between the two snapshots the pace
uses), each with its denominator, and the ratio of recent incidence to the expected incidence from
registration. Recent incidence is graded for risk only when its denominator is at least 50
(provisional).

A source may also report its own incidence figure (`reportedIncidencePct`). It is kept separate from
the calculated one. `incidence.basis` says which is available: `CALCULATED`, `SOURCE_REPORTED` (a
rate without the counts behind it) or `NOT_AVAILABLE`. A source-reported rate is used for risk only
when nothing can be calculated, and then at Watch at most, because its volume cannot be checked.

Both policies are marked `provisional: true` in every response and in the UI. Which definition is
correct is an open business question (below).

## Quota groups

A project may register up to 12 quota groups of up to 200 cells each. No groups means quota data is
"Not tracked".

| Concept | Rule |
|---|---|
| Marginal group (`MARGINAL`) | Exactly one dimension, for example Gender |
| Interlocked group (`INTERLOCKED`) | Two or more dimensions; every cell is one combination, for example Female and 18-44 |
| Hard cell (`HARD`, default) | Graded for risk when it lags |
| Soft cell (`SOFT`) | Shown with its figures, never graded for risk |
| Mutually exclusive | Default `true`. Two cells may not have the same attribute values (`OVERLAPPING_CELLS`) |
| Exhaustive | Default `true`. The cells together cover the whole sample |

For each cell, from its latest current observation: net valid completes, remaining, over-delivery,
completion % (`cell net valid ÷ cell target`) and lag (`overall completion % − cell completion %`, in
percentage points; positive means the cell is behind).

**Never sum across groups.** A respondent sits in one cell of every group, so groups overlap. Each
group is shown on its own, and no figure adds cells of different groups.

**Reconciliation applies only to a group declared both mutually exclusive and exhaustive:**

- at registration its cell targets must sum to the target sample (`TARGETS_DO_NOT_RECONCILE`);
- when every cell of the group is observed at the time of a project snapshot, the cells must sum to
  that snapshot's net valid completes (`QUOTA_DOES_NOT_RECONCILE`);
- only such a group, fully reported, has a group-level remaining figure.

A group that is not both (for example a soft minimum on one segment) is never reconciled with the
project total. In every group, a cell's count cannot exceed the project's net valid completes at the
same time (`EXCEEDS_PROJECT`).

**Same moment only.** A cell's lag is measured against the project's completion at the **same
observation time**. If the cells of a group were observed at different times, or no project snapshot
exists at that time, the lag is not calculated and the reason is stated.

The cell that drives the quota risk rule is the hard cell with the largest positive lag that still
has sample remaining, across all groups. Quota-cell counts are net valid completes, so they are not
required to rise from one observation to the next.

## Vendors

Vendor data has its own records and its own grains. Displayed vendor figures are never summed across
vendors, grains or time, and are never added to project snapshots.

| Record | Rule |
|---|---|
| Vendor | A stable ID (`VN-101`) and a name. Created the first time an allocation uses the ID. A name is never overwritten by an import (`CONFLICT`) |
| Allocation | One per vendor per project: allocated completes (optional), CPI with currency (optional), status `ACTIVE`, `PAUSED` or `CLOSED`. It is current state, so a changed row updates it and the audit event keeps the values before and after |
| Vendor observation, `VENDOR` grain | Cumulative counts of one vendor on one project |
| Vendor observation, `VENDOR_QUOTA` grain | The same for one vendor inside one quota cell |
| Commitment | Additional valid completes a vendor has indicated, with a status |

A vendor observation or a commitment is refused for a vendor that has no allocation on that project
(`VENDOR_NOT_ALLOCATED`), and for a vendor that is not known at all (`UNKNOWN_VENDOR`).

Derived per vendor observation: valid completes (`gross − confirmed rejected`, unknown when
rejections were not reported), rejection rate, conversion rate, incidence under the project's policy,
allocation filled % (`valid ÷ allocated`) and allocation remaining. The two grains are separate
cumulative series and each must be monotonic on its own.

Consistency with the project (upper bounds only): at one observation time a vendor's gross completes
cannot exceed the project's (`EXCEEDS_PROJECT`), and the `VENDOR`-grain gross completes of all vendors
together cannot exceed the project's (`VENDORS_EXCEED_PROJECT`).

**Commitments** keep four states apart:

| Status | Meaning | In the capacity summary |
|---|---|---|
| `CONFIRMED` | The vendor confirmed the additional valid completes. The number is required | `confirmedAdditionalCompletes` |
| `UNCONFIRMED` | An estimate that has not been confirmed | `unconfirmedAdditionalCompletes` |
| `UNKNOWN` | Capacity was asked for and is not known. Also any commitment that is not declined and states no number | `unknownCount` |
| `DECLINED` | The vendor declined | `declinedCount` |

The totals are never merged. Only confirmed capacity should be relied on, and the UI says so. Past
delivery is not treated as future capacity. No calculation uses capacity: the baseline projection and
the risk classification do not include any vendor commitment.

A commitment is identified by its `commitmentId`. Changing it needs a later `updatedAt`, so older
information never replaces newer (`STALE_UPDATE`), and it cannot be moved to another vendor or
project (`CONFLICT`).

## Data availability

Every performance payload lists what is and is not known, so a missing figure is explained instead of
being read as zero.

| Key | `AVAILABLE` when | Otherwise |
|---|---|---|
| `projectSnapshots` | At least one current snapshot | `NOT_REPORTED` |
| `traffic` | The latest snapshot reports both starts and screening terminates | `PARTIAL` when a snapshot exists without them; `NOT_REPORTED` with no snapshot |
| `loi` | Median LOI is reported | `NOT_REPORTED` |
| `pendingReview` | Pending review is reported | `NOT_REPORTED` |
| `quota` | At least one quota cell has an observation | `NOT_TRACKED` when no quota group is registered; else `NOT_REPORTED` |
| `vendor` | At least one allocated vendor has a `VENDOR`-grain observation | `NOT_TRACKED` when no vendor is allocated; else `NOT_REPORTED` |
| `vendorQuota` | At least one `VENDOR_QUOTA`-grain observation | `NOT_TRACKED` when no vendor is allocated or no quota group is registered; else `NOT_REPORTED` |
| `commitments` | At least one commitment | `NOT_TRACKED` when no vendor is allocated; else `NOT_REPORTED` |
| `financials` | Client CPI or budget was given | `NOT_PROVIDED` (optional; monitoring does not need them) |

## Per-project rule overrides

The provisional thresholds in `src/rules.js` are global defaults. A project can change them in two ways,
and the performance payload lists every value that differs from the default (`rules.overridden`, with
its unit) together with the rules version in force and the version the project was registered under.

Project settings: `expectedUpdateIntervalHours` (default 24) and `overDeliveryTolerancePct` (default 5).

`ruleOverrides`, an object of `"section.name": number`:

| Key | Default | Unit | Allowed range |
|---|---|---|---|
| `pace.lookbackHours` | 72 | hours | 1 to 720 |
| `shortfall.criticalShareOfTarget` | 0.1 | ratio of projected shortfall to target (0.1 = 10%) | 0.01 to 1 |
| `rejection.watchRatePct` | 5 | % of gross completes | 0.1 to 100 |
| `rejection.atRiskRatePct` | 10 | % of gross completes | 0.1 to 100 |
| `rejection.minGrossCompletes` | 30 | gross completes | 1 to 100,000 |
| `incidence.watchRatio` | 0.8 | ratio of observed to expected incidence | 0.01 to 1 |
| `incidence.atRiskRatio` | 0.6 | ratio of observed to expected incidence | 0.01 to 1 |
| `incidence.minScreened` | 50 | respondents in the policy's denominator | 1 to 100,000 |
| `loi.watchRatioAbove` | 1.25 | ratio of observed to expected LOI | 1 to 10 |
| `quota.watchLagPoints` | 20 | percentage points behind overall completion | 1 to 100 |
| `quota.atRiskLagPoints` | 40 | percentage points behind overall completion | 1 to 100 |

Any other key, or a value outside its range, is refused (`INVALID_OVERRIDE`). After the overrides are
applied, the rejection watch threshold must not exceed the at-risk threshold, the incidence at-risk
ratio must not exceed the watch ratio, and the quota watch lag must not exceed the at-risk lag. The
stale multiplier cannot be overridden.

## Risk classification

Transparent rules, not a score. Every rule that fires is returned as a reason with a code, a severity,
a plain-language message, a `provisional` flag and its **evidence**: the observed value, the threshold
and its unit, and the denominator where one applies. The risk level is derived from the reasons. The
thresholds below are the provisional defaults; a project's overrides replace them.

Evaluated in this order:

1. **Fieldwork closed** → `COMPLETED`. Delivery rules are not applied. If it closed below target
   (`CLOSED_BELOW_TARGET`) or beyond the over-delivery tolerance, that is stated as information.
2. **No snapshot** (`NO_SNAPSHOTS`) → `INSUFFICIENT_DATA`.
3. **Stale data** (`STALE_DATA`) → `INSUFFICIENT_DATA`. The project is never rated on track from old
   data. A passed deadline with sample outstanding at the last snapshot is still listed as a
   `DEADLINE_PASSED` reason, but the level stays `INSUFFICIENT_DATA` (approved policy 13).
4. **Signals observed in the data** (soft launch and full launch):

   | Reason | Fires when | Severity |
   |---|---|---|
   | `HIGH_REJECTION_RATE` | rejection rate ≥ 10% and gross ≥ 30 | At risk (provisional) |
   | `ELEVATED_REJECTION_RATE` | rejection rate ≥ 5% and gross ≥ 30 | Watch (provisional) |
   | `REJECTION_RATE_BELOW_MINIMUM_VOLUME` | rejection rate ≥ 5% on fewer than 30 gross completes | Info |
   | `INCIDENCE_WELL_BELOW_EXPECTED` | recent incidence < 60% of expected, ≥ 50 in the denominator | At risk (provisional) |
   | `INCIDENCE_BELOW_EXPECTED` | recent incidence < 80% of expected, ≥ 50 in the denominator | Watch (provisional) |
   | `INCIDENCE_BELOW_MINIMUM_VOLUME` | recent incidence < 80% of expected on fewer than 50 | Info |
   | `SOURCE_REPORTED_INCIDENCE_BELOW_EXPECTED` | no incidence can be calculated and the source-reported rate is < 80% of expected | Watch (provisional) |
   | `LOI_ABOVE_EXPECTED` | median LOI > 125% of expected | Watch (provisional) |
   | `QUOTA_CELL_FAR_BEHIND` | worst hard cell ≥ 40 points behind overall completion | At risk (provisional) |
   | `QUOTA_CELL_LAGGING` | worst hard cell ≥ 20 points behind | Watch (provisional) |
   | `OVER_DELIVERY_BEYOND_TOLERANCE` | net valid above the allowed maximum | Watch (provisional) |
   | `DATA_OVERDUE` | freshness is `OVERDUE` | Watch |

5. **Soft launch** → `SOFT_LAUNCH_REVIEW`. Signals above are listed; pace rules are not applied to a
   deliberately limited launch.
6. **Delivery rules** (full launch), measured against the fieldwork closure deadline:

   | Reason | Fires when | Severity |
   |---|---|---|
   | `TARGET_REACHED` | nothing remains | Info |
   | `DEADLINE_PASSED` | deadline passed with sample outstanding | Critical |
   | `PACE_UNAVAILABLE` | no pace can be observed (fewer than two snapshots, or fewer than two since full launch) | → `INSUFFICIENT_DATA`, whatever signals were listed |
   | `NO_NET_PROGRESS` | observed pace ≤ 0 with sample outstanding | Critical |
   | `PROJECTED_SHORTFALL_MAJOR` | projected shortfall ≥ 10% of target | Critical (provisional) |
   | `PROJECTED_SHORTFALL` | any smaller projected shortfall | At risk (provisional) |

7. **Level** = highest severity among the reasons: Critical → `CRITICAL`, At risk → `AT_RISK`, Watch →
   `WATCH`, otherwise `ON_TRACK` (with `PACE_SUFFICIENT` stating the pace that justified it, unless the
   target is already reached).

Display priority: Critical, At risk, Insufficient data, Soft launch review, Watch, On track, Completed;
then nearest deadline, then project ID. "Needs attention" = Critical + At risk + Insufficient data.

The messages state observations ("Rejection rate is 20.4% of gross completes (at-risk threshold 8%).").
They do not claim causes.

Portfolio totals cover active projects only. A stale project contributes its last known figures, and
the share of the target, the net valid completes and the outstanding sample that rests on stale
projects is reported beside the totals, so stale is never read as confirmed healthy. A project whose
net valid completes are unknown is counted separately and not added as zero.

## Ingestion rules

Changes come from five operations: register a project, record a snapshot (with optional quota and
vendor figures for the same moment), import a CSV file (five templates, see `docs/DATA_MODEL.md`),
record a soft launch review, and record a stage change.

| Operation | Steps |
|---|---|
| Register a project, record a snapshot, import a CSV file | Two steps: preview, then confirm. Each has a read-only preview method (`previewProjectRegistration`, `previewSnapshot`, `previewCsvImport`) that runs the same code on a throw-away copy and saves nothing, so what is previewed is what would be saved |
| Record a soft launch review, record a stage change | Single step. There is no preview method; the change is validated when it is submitted and is saved or refused as a whole |

### Authorisation

Every change needs a signed, single-use operator grant issued by the web server for exactly that
operation and those arguments (`src/auth.js`). Without one, or when changes are disabled, the change
is refused before anything is read or written. The operator named in the audit trail comes from the
verified grant, never from the payload. A payload that names its own actor, role or approval is
refused: those are unknown fields (see "Strict input").

For a change that is previewed first (registration, snapshot, correction, CSV import), the web
server issues that grant only for exactly what was previewed: the confirmation must carry the token
of a valid preview of the same data, made in the same operator session within the last ten minutes,
not used before, and calculated against data that has not changed since. Otherwise nothing is saved
and the change must be previewed again (see "Request flow: a change" in
[ARCHITECTURE.md](ARCHITECTURE.md)).

### Validation

- Required fields must be present. An empty optional field is "not provided", never zero.
- Text is plain text of at most 200 characters (1,000 for the audience, a review reason and a
  commitment's source note). Text may not start with `=`, `+`, `-`, `@`, a tab or a carriage return
  (`FORMULA_NOT_ALLOWED`) and may not contain control characters.
- Numbers must be numbers; counts are whole numbers from 0 to 100,000,000.
- One set of cumulative counts must be consistent with itself: confirmed rejections ≤ gross
  (`EXCEEDS_GROSS`); pending review ≤ gross − confirmed rejections (`EXCEEDS_UNREVIEWED`); qualified
  over-quotas ≤ over-quotas, and over-quotas must be reported with them (`EXCEEDS_OVER_QUOTAS`,
  `REQUIRED`); starts ≥ the sum of the reported outcomes (`BELOW_OUTCOMES`).
- An observation cannot be dated before the project's fieldwork start (`BEFORE_FIELDWORK_START`) or
  in the future (`IN_THE_FUTURE`), and must belong to a registered project (`UNKNOWN_PROJECT`), a
  defined quota cell (`UNKNOWN_QUOTA_CELL`) and an allocated vendor.
- CSV files are parsed strictly: the header names must match the template exactly (any order, no
  unknown or duplicate columns), every row has as many values as the header, and a key may appear once
  per file (`DUPLICATE_ROW`). No AI model takes part in parsing or column mapping.
- Unknown fields are refused, never dropped (see "Strict input"). Unknown CSV columns are refused at
  the header.

### Strict input

A field that is not part of a payload is refused with the code `UNKNOWN_FIELD`. It is never silently
dropped, because a dropped misspelt field would turn its value into "not reported". Decided by the
product owner on 3 December 2026 (question 14 below).

| Payload | Where unknown fields are refused |
|---|---|
| Project registration | The top level, each quota group and each quota cell. The keys of `ruleOverrides` are checked against the list of overridable thresholds (`INVALID_OVERRIDE`) |
| Snapshot and correction | The top level, each `quota[]` entry and each `vendors[]` entry. In a vendor entry `projectId` and `observedAt` are refused as well, because they are taken from the snapshot |
| Soft launch review | The whole payload: only `projectId`, `decision` and `reason` are accepted |
| Stage change | The whole payload: only `projectId`, `fieldworkStage` and `effectiveAt` are accepted |
| CSV file | A column that is not in the template is refused at the header (`UNKNOWN_COLUMN`), before any row is read. The rows read from the file pass the same strict check as a form payload |

- The message names the field. It suggests the accepted field the name most likely stands for
  ("Did you mean ...?"): letter case, `_` and `-` are ignored, up to two typing errors are allowed,
  and a shortened or lengthened name is matched when it fits exactly one field. When nothing is
  close, the message lists the accepted fields.
- The echoed name is shortened to 60 characters and unusual characters in it are replaced.
- At most ten unknown fields are listed, with a count of the rest.
- A payload that claims `actor`, `role`, `approved`, `recordedBy` or similar is therefore refused
  field by field. Before this rule those fields were ignored.
- Like any other error, an unknown field refuses the change as a whole.

### All or nothing

A change with any error is refused as a whole: nothing is saved, no audit event is written, the
revision does not move and the grant is not consumed. A refused change also **counts nothing**, in the
preview and in the commit: the rows that were acceptable on their own are not reported as created,
because that would suggest they were saved. A CSV file is imported completely or not at all, and a
snapshot with its quota and vendor figures is one change.

### Idempotence and repeated requests

A record that is identical to one already stored is `unchanged`: it is safe to send again. Every
saved result, every preview and every audit event has an `eventType`:

| Event type | Meaning |
|---|---|
| `CHANGE` | Business data changed |
| `REPLAY` | An identical request was recognised and nothing changed (`changesNothing: true`) |

A replay is still a recorded request: it consumes its grant, increases the store revision by one and
appends one audit event. Definitions:

| Request | Outcome |
|---|---|
| **A new successful import**: a file whose content was not imported before, with every row valid | Creates the records and one import record. Audit event `importCsv` / `CHANGE` |
| **An idempotent replay of an import**: the same file again. It is recognised by its import ID (a hash of the template type and the normalised file content) before any row is read | Creates no business record and no second import record. Audit event `importCsv` / `REPLAY`, which carries the **same** import ID, names the projects of the original import and holds `summary.replayOf { importId, importedAt, importedBy }`. The result reports when and by whom the file was imported (`alreadyImported`) |
| **A re-sent identical record**: a snapshot or a registration that is already stored with the same values | `REPLAY`. The event names the project, and the impact shows equal figures before and after |
| **A file that was not imported before, whose rows are all already stored** | `REPLAY`. No observation is created and the event names the projects. Because the file itself is new, it gets its own import record, with every row counted as `unchanged` |

- The answer to a replayed import is deterministic: every further attempt returns the same result,
  apart from its own event ID, request ID, time and revision.
- A soft launch review and a stage change are never idempotent: a review is always a new record, and
  repeating a stage change is refused (`INVALID_TRANSITION`). Their events are always `CHANGE`.
- `getAuditTrail` returns the `eventType` of every event. An event stored before this field existed
  is reported as `CHANGE`. The project page labels a replay "Repeat: nothing changed".

### Observation history

Counts are cumulative, and a stored observation is never overwritten.

| Situation | Outcome |
|---|---|
| Same key, same time, same values as a stored observation | `unchanged`. A request in which nothing else changes either is recorded as a `REPLAY` |
| Same key, same time, **different** values | `CONFLICT`: refused |
| Sent as an explicit correction (`correctsSnapshotId` on a snapshot) | `corrected`: a new record is stored, the old one is kept, marked `SUPERSEDED` and linked to the new one in both directions |
| A count below the nearest earlier observation | `CUMULATIVE_DECREASE`: refused |
| A historical (out-of-order) observation with a count above the nearest later observation | `EXCEEDS_LATER_OBSERVATION`: refused |

- A correction applies to the snapshot it names and to the quota and vendor figures sent with it.
  A CSV import cannot correct: a differing row is a `CONFLICT`.
- Superseded records stay in the history with their values, and the audit event of the correction
  holds the values before and after. They take no part in any calculation.
- Monotonic counts for a project snapshot: starts, gross completes, confirmed rejections, screening
  terminates, over-quotas, qualified over-quotas, dropouts, technical failures. For a vendor
  observation the same without technical failures. A count that is unknown in an observation is
  skipped, never assumed.
- Not monotonic by design: pending review (reviews get resolved), net valid completes (rejections
  can outnumber new completes) and quota-cell valid completes.
- An out-of-order observation is accepted when every known count fits between its earlier and later
  neighbours.

### Audit and revision

Every saved request appends exactly one audit event, in the same atomic file replacement as the data
it describes and the grant it consumed. Each event has an `eventType`: `CHANGE` when business data
changed, `REPLAY` when an identical request was recognised and nothing changed. A refused request
appends nothing. Events are hash-chained, and the store's `revision` always equals the number of
audit events. A store where the two differ, or whose chain is broken, is refused when it is loaded.

What the trail is and is not:

- It is a hash chain inside the local store file.
- It detects edits, deletions and reordering made outside the application, and a revision that does
  not match the event count.
- It is not externally anchored. It gives no guarantee against someone with administrator or file
  access rewriting the entire local store, trail and revision together. For example, removing the
  newest events **and** lowering the revision by hand to match is not detectable.
- No external audit service is used in Phase 1.

Details: `docs/DATA_MODEL.md`.

## Worked examples (synthetic seed at the reference time, asserted by the tests)

**Pace and projection, QP-2602.** Target 800. Latest snapshot: gross 492, rejected 17 → net 475,
remaining 325, completion 59.4%. Deadline in 56 h (2.33 days) → required pace 139.3/day. Net change
over the 72-hour window: +121 → observed pace 40.3/day. Projection: floor(475 + 40.33 × 2.33) = 569 →
shortfall 231 (28.9% of target) → `PROJECTED_SHORTFALL_MAJOR` → **Critical**. The vendors have stated
120 confirmed and 80 unconfirmed additional completes and one request is unanswered; none of it is in
the projection.

**Quality, QP-2605.** Target 600. Latest snapshot: gross 530, confirmed rejected 108, pending review
26 → net 422, outstanding 178. Replacement requirement = min(108, 178) = 108, so 70 of the outstanding
sample is not yet delivered. Net valid if all pending were rejected: 396. Rejection rate 20.4% against
this project's overridden at-risk threshold of 8% → `HIGH_REJECTION_RATE` → **At risk**. Between the
fifth and sixth snapshots net valid fell from 375 to 370, because a review confirmed 70 rejections
while 65 completes were added.

**Quota, QP-2604.** Target 1,200, net 847 at the latest snapshot → overall completion 70.6%. The
"Age band" group is mutually exclusive and exhaustive: targets 480 + 480 + 240 = 1,200 and completes
400 + 345 + 102 = 847, so it reconciles. The 55+ cell is at 102 of 240 = 42.5%, 28.1 points behind →
`QUOTA_CELL_LAGGING` → **Watch**. The "Metro minimum" group is a single soft cell and is not
exhaustive: it is shown, not reconciled and not graded.

## Business decisions (approved 3 December 2026)

The product owner accepted Phase 1 on 3 December 2026 and approved the eighteen policies below, with
four explicit clarifications. They are **configurable product policies of QuotaPilot AI, not universal
industry standards**: the thresholds stay provisional defaults that a project can override within the
ranges in "Per-project rule overrides", and any of them can be revisited.

### Approved clarifications

1. **Incidence.** Policy A remains the default. Policy B and source-reported incidence are retained.
   Incidence trends are compared only when the underlying metric definitions are compatible. A change
   of definition (another policy, or a switch between a calculated and a source-reported rate) is
   flagged; it is never drawn as if it were a movement in incidence.
2. **Quotas.** Marginal and interlocked quota groups are retained. Overlapping groups are never
   aggregated, and joint quota feasibility is never inferred from marginal counts alone.
3. **Time zones.** Calendar-day reporting and daily trend buckets use the project's local time zone.
   Rolling pace and deadline calculations keep using actual elapsed time in UTC. Calendar-day analytics
   must account for daylight-saving transitions (a local day can be 23 or 25 hours long). A day without
   an observation is missing data: it is never shown as zero delivery.
4. **Vendor capacity.** Confirmed and unconfirmed capacity stay separate from the baseline
   constant-pace projection. Explicitly recorded capacity may be used in future recovery scenarios,
   with its constraints and assumptions stated.
5. **Everything else.** All other provisional defaults are retained.

What this changes in the code today: nothing. Phase 1 already behaves as clarifications 1, 2 and 4
describe for the figures it shows, and it computes no calendar-day bucket and no trend comparison yet.
Clarification 3 and the trend rule of clarification 1 are requirements on Phase 2, recorded here so
that Phase 2 is built to them.

### The eighteen policies

| # | Question | Approved policy | Status |
|---|---|---|---|
| 1 | **Incidence definition.** Do over-quotas count as qualified? Which policy is the default? | Policy A is the default; Policy B only with source-established qualified over-quotas; source-reported incidence kept separate. See clarification 1 | Approved, with clarification |
| 2 | **Risk thresholds.** Rejection 5% / 10%, incidence 80% / 60%, LOI 125%, quota lag 20 / 40 points, shortfall 10% of target | Provisional defaults, overridable per project within fixed ranges | Approved as the default |
| 3 | **Freshness.** Should the stale multiplier depend on fieldwork length or time to deadline? | Expected update interval per project (default 24 h); overdue after one interval, stale after twice the interval | Approved as the default |
| 4 | **Pace window.** 72 hours for every project? Weekday or time-of-day weighting? | 72 h of elapsed time, overridable per project; no weighting | Approved as the default |
| 5 | **Quota structure.** Nested quotas, minimum versus maximum cells, grading of soft cells | Marginal and interlocked groups, hard and soft cells; soft cells are never graded. See clarification 2 | Approved, with clarification |
| 6 | **Rejections.** When is a rejection confirmed? Do pending or expected rejections reduce the projection? | The confirmed count from the snapshot is deducted; pending review is shown and not deducted; neither is projected | Approved as the default |
| 7 | **Vendor capacity.** Should commitments enter the projection or the risk level? | Recorded and shown by status; used in no baseline calculation. See clarification 4 | Approved, with clarification |
| 8 | **Soft launch.** Go / no-go criteria for full launch | Rule-based findings as evidence; a person records Go, Hold or Review required; no criterion is enforced | Approved as the default |
| 9 | **Over-delivery.** Is exceeding the target acceptable, and by how much? | Tolerance 5% of target per project; beyond it is Watch | Approved as the default |
| 10 | **Deadline.** Should the client delivery date carry its own risk rule? | Risk is measured against fieldwork closure; client delivery is tracked separately and not rated | Approved as the default |
| 11 | **Portfolio totals.** Are stale projects included? | Included at last known values, with the stale share of each total shown | Approved as the default |
| 12 | **Minimum volumes.** 30 gross completes and 50 in the incidence denominator before a rate is graded | Provisional heuristics, overridable per project | Approved as the default |
| 13 | **Stale and past the deadline.** Should it be Critical? | `INSUFFICIENT_DATA`, with the passed deadline listed as a reason: missing data never makes a project on track, and is not treated as a confirmed miss | Approved as the default |
| 14 | **Unknown fields in a payload.** | Refused by name (`UNKNOWN_FIELD`), never ignored; unknown CSV columns likewise | Decided and implemented, 3 December 2026 |
| 15 | **Source-reported incidence.** How much weight does a rate without counts carry? | Kept separate; Watch at most, and only when nothing can be calculated. See clarification 1 | Approved, with clarification |
| 16 | **Vendor and project reconciliation.** Must vendor figures add up to the project? | Upper bounds only: vendors cannot exceed the project at the same observation time | Approved as the default |
| 17 | **Corrections.** Can a CSV import correct stored observations? | Only an explicit correction of a named snapshot through manual entry; a differing CSV row is a conflict | Approved as the default |
| 18 | **Time zones.** Does a day follow the project's time zone? | Elapsed UTC time for rolling pace and deadlines; the project's local time zone for calendar-day reporting and daily buckets. See clarification 3 | Approved, with clarification |

### Technical decisions accepted with Phase 1

- GraftCode Gateway 1.5.1 is retained.
- The local audit trail and its documented limitation are accepted: it is not externally anchored and
  cannot detect an administrator rewriting the whole local store.
- The security and authorisation architecture and the test-data isolation are retained as built.

## Phase 2 analytical and recovery rules

Phase 2 builds on the policies above and does not change the risk classification. Its provisional
settings are `ANALYTICS` in `src/rules.js` (version `phase2-provisional-1`). The full definitions,
formulas and constraints are in [PHASE2_ANALYTICS.md](PHASE2_ANALYTICS.md). In short:

- Incidence windows and intervals use differences of cumulative counts under one policy, never
  averaged rates; a change of calculable definition is flagged and not drawn as a trend.
- Calendar days use the project's local zone (rules in `src/tzrules.js`, verified against ICU);
  a day without an observation has no figure; a multi-day change is an interval, not daily delivery.
- Checkpoints name the first observation at or above 30/50/70%; no crossing time is invented.
- Hard quota cells are delivery constraints, soft ones are not; covering the total target with a hard
  cell unmet is "not delivered as specified"; joint feasibility of overlapping marginal groups is
  never inferred.
- Vendors are compared inside one project with each rate's own denominator; no composite score, no
  currency conversion; missing data is not poor performance.
- Approved on 3 December 2026 (see "Approved business decisions" in PHASE2_ANALYTICS.md): the recovery
  budget is the available budget supplied in the scenario (the project `budget` is the overall budget,
  and an unknown budget stays unknown); confirmation and incrementality of vendor capacity are separate
  and only explicitly incremental capacity enters the confirmed projection; overall project risk and
  issue severity stay separate, aggregate and mandatory quota risk are shown apart, and nothing is
  called fully feasible while a quota, capacity or budget constraint is unresolved.
- Recovery simulation is read-only. Confirmed, conditional and uncounted capacity are kept apart;
  project-level capacity never reaches a cell; cost needs a declared CPI basis (a gross-complete CPI is
  converted only through the vendor's observed rejection rate); unknown cost or budget is never zero;
  extensions and relaxations are hypothetical and list the client approval they need.
