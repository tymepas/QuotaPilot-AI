'use strict';
/**
 * Builds the reproducible synthetic fieldwork dataset (store schema v2).
 *
 * Everything is SYNTHETIC: fictional clients, projects, vendors and figures. No
 * respondent-level or confidential data. The delivery story of each project (cumulative
 * gross and rejected completes) is authored by hand below; traffic outcomes (terminates,
 * over-quotas, dropouts, starts) are derived with a seeded PRNG, so the same seed always
 * gives byte-identical output. The Phase 1 additions (quota groups, vendors, commitments,
 * pending review, source-reported incidence) are authored by hand and do not draw from the
 * PRNG, so the Phase 0 delivery figures are unchanged. So are the Phase 2 additions (the
 * interlocked quota of QP-2605, the closing quota of QP-2608 and declared CPI billing bases):
 * no project, snapshot or traffic figure changed.
 *
 * One story, two reference times. The story is authored against the FIXTURE reference time
 * (3 December 2026, 09:00 UTC), which tests, test stores and recorded evidence use and which
 * never moves. The DEMO workspace tells the same story as of the demonstration day: every
 * synthetic timestamp (observations, deadlines, commitments, stage history, recorded times) is
 * moved by the same offset as the reference time, so freshness, time left to each deadline,
 * rolling pace, commitment validity, quota gaps, risk and recovery outcomes stay the same. Only
 * calendar labels change. The seed holds no audit events, approvals or grants, so nothing
 * genuine is rewritten.
 *
 *   node tools/build-seed.js          writes data/seed.json (fixture) and data/demo-seed.json (demo)
 *   require('./build-seed').buildSeed()   returns the fixture dataset object
 *   require('./build-seed').buildSeed({ referenceTime })   returns the same story as of referenceTime
 */
const fs = require('node:fs');
const path = require('node:path');
const { RULES } = require('../src/rules');
const { SCHEMA_VERSION } = require('../src/model');

const SEED = 20261205;
/** Reference time of the deterministic test fixture. Tests depend on it: do not change it. */
const FIXTURE_REFERENCE_TIME = '2026-12-03T09:00:00Z';
/** Kept for existing callers: the fixture reference time. */
const REFERENCE_TIME = FIXTURE_REFERENCE_TIME;
/** Reference time of the demo workspace seed: 5 December 2026, 10:30 in India (05:00 UTC). */
const DEMO_REFERENCE_TIME = '2026-12-05T05:00:00Z';
const ISO_UTC_SECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');

/** Moves every ISO 8601 UTC timestamp in a value by deltaMs. Other values are copied unchanged. */
function shiftTimestamps(value, deltaMs) {
  if (typeof value === 'string') return ISO_UTC_SECONDS.test(value) ? iso(Date.parse(value) + deltaMs) : value;
  if (Array.isArray(value)) return value.map((item) => shiftTimestamps(item, deltaMs));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shiftTimestamps(item, deltaMs)]));
  }
  return value;
}

/** The offset that moves the fixture story to a reference time. Refuses anything but a whole-minute ISO 8601 UTC time. */
function referenceShiftMs(referenceTime) {
  if (typeof referenceTime !== 'string' || !ISO_UTC_SECONDS.test(referenceTime) || Number.isNaN(Date.parse(referenceTime))) {
    throw new Error('The demo reference time must be an ISO 8601 UTC time such as 2026-12-05T05:00:00Z.');
  }
  const delta = Date.parse(referenceTime) - Date.parse(FIXTURE_REFERENCE_TIME);
  if (delta % 60000 !== 0) throw new Error('The demo reference time must be a whole minute.');
  return delta;
}

/** mulberry32: small deterministic PRNG. */
function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Daily timestamps from `first` (ISO) for `count` days. */
function daily(first, count, stepDays = 1) {
  const start = Date.parse(first);
  return Array.from({ length: count }, (_, i) => iso(start + i * stepDays * 86400000));
}

const marginal = (groupId, name, dimension, cells, options = {}) => ({
  groupId, name, kind: 'MARGINAL', dimensions: [dimension],
  mutuallyExclusive: options.mutuallyExclusive ?? true, exhaustive: options.exhaustive ?? true,
  cells: cells.map((c) => ({ cellId: c.cellId, label: c.label, attributes: { [dimension]: c.value ?? c.label }, target: c.target, enforcement: c.enforcement ?? 'HARD' })),
});

/**
 * Scenario definitions. `incidence` is the fraction qualifying in each interval
 * (interval i ends at snapshot i). `loi` is the cumulative observed median LOI in
 * minutes, or null where the source did not report it.
 *
 * `quotaCompletes` maps a quota cell to its net valid completes per snapshot.
 * `vendors` lists allocations; a vendor's `observations` are cumulative and start at
 * snapshot index `from`. `byQuota` are vendor-by-quota observations at the latest snapshot.
 */
const SCENARIOS = [
  {
    scenario: 'HEALTHY',
    project: {
      projectId: 'QP-2601', projectName: 'Retail Banking Satisfaction Tracker - Wave 4', clientName: 'Northbank Mutual',
      market: 'United Kingdom', marketCode: 'GB', audience: 'Current account holders, 18+', fieldworkStage: 'FULL_LAUNCH',
      targetSample: 1000, expectedIncidencePct: 35, expectedLoiMinutes: 12, startAt: '2026-11-26T08:00:00Z',
      deadlineAt: '2026-12-09T17:00:00Z', currency: 'GBP',
      timezone: 'Europe/London', clientDeliveryAt: '2026-12-14T17:00:00Z', clientCpi: 4.2, budget: 4200,
    },
    times: daily('2026-11-27T08:00:00Z', 7),
    gross: [95, 190, 280, 372, 468, 560, 655],
    rejected: [2, 5, 8, 11, 14, 17, 20],
    incidence: [0.36, 0.35, 0.35, 0.34, 0.36, 0.35, 0.35],
    loi: [12.6, 12.5, 12.4, 12.4, 12.3, 12.4, 12.4],
    quotaGroups: [
      marginal('gender', 'Gender', 'Gender', [{ cellId: 'F', label: 'Female', target: 500 }, { cellId: 'M', label: 'Male', target: 500 }]),
      {
        // Interlocked: every cell is one combination of the two dimensions.
        groupId: 'gender-age', name: 'Gender x Age', kind: 'INTERLOCKED', dimensions: ['Gender', 'Age'], mutuallyExclusive: true, exhaustive: true,
        cells: [
          { cellId: 'F_18_44', label: 'Female, 18-44', attributes: { Gender: 'Female', Age: '18-44' }, target: 260, enforcement: 'HARD' },
          { cellId: 'F_45P', label: 'Female, 45+', attributes: { Gender: 'Female', Age: '45+' }, target: 240, enforcement: 'HARD' },
          { cellId: 'M_18_44', label: 'Male, 18-44', attributes: { Gender: 'Male', Age: '18-44' }, target: 260, enforcement: 'HARD' },
          { cellId: 'M_45P', label: 'Male, 45+', attributes: { Gender: 'Male', Age: '45+' }, target: 240, enforcement: 'HARD' },
        ],
      },
    ],
    quotaCompletes: {
      F: [47, 94, 138, 183, 230, 275, 322],
      M: [46, 91, 134, 178, 224, 268, 313],
      // The interlocked cells split each gender, so they agree with the marginal group.
      F_18_44: [25, 49, 72, 96, 120, 144, 168],
      F_45P: [22, 45, 66, 87, 110, 131, 154],
      M_18_44: [24, 47, 69, 92, 116, 139, 162],
      M_45P: [22, 44, 65, 86, 108, 129, 151],
    },
    vendors: [
      { vendorId: 'VN-101', allocatedCompletes: 600, cpi: 2.6, from: 4, gross: [281, 336, 393], rejected: [8, 10, 12], traffic: 0.35 },
      // This vendor reports completes only: its traffic outcomes stay unknown.
      // Its CPI has no declared billing basis, so no cost is ever calculated from it.
      { vendorId: 'VN-102', allocatedCompletes: 400, cpi: 2.9, cpiBasis: null, from: 4, gross: [187, 224, 262], rejected: [6, 7, 8], traffic: null },
    ],
    commitments: [],
  },
  {
    scenario: 'DEADLINE_PACE_SHORTFALL',
    project: {
      projectId: 'QP-2602', projectName: 'EV Purchase Intent Study', clientName: 'Voltaris Mobility',
      market: 'Germany', marketCode: 'DE', audience: 'New car intenders, next 24 months', fieldworkStage: 'FULL_LAUNCH',
      targetSample: 800, expectedIncidencePct: 25, expectedLoiMinutes: 15, startAt: '2026-11-24T08:00:00Z',
      deadlineAt: '2026-12-05T17:00:00Z', currency: 'EUR',
      timezone: 'Europe/Berlin', clientDeliveryAt: '2026-12-09T17:00:00Z', clientCpi: 6.5, budget: 5200,
    },
    times: daily('2026-11-25T07:30:00Z', 9),
    gross: [70, 140, 205, 265, 318, 365, 410, 452, 492],
    rejected: [1, 3, 5, 7, 9, 11, 13, 15, 17],
    incidence: [0.26, 0.25, 0.25, 0.24, 0.24, 0.23, 0.24, 0.23, 0.23],
    loi: [15.9, 15.8, 15.9, 15.8, 15.7, 15.8, 15.8, 15.8, 15.8],
    quotaGroups: [],
    quotaCompletes: {},
    vendors: [
      { vendorId: 'VN-101', allocatedCompletes: 500, cpi: 4.1, from: 6, gross: [262, 289, 314], rejected: [8, 9, 10], traffic: 0.24 },
      { vendorId: 'VN-103', allocatedCompletes: 300, cpi: 4.4, from: 6, gross: [148, 163, 178], rejected: [5, 6, 7], traffic: 0.22 },
      // Allocated, but the allocation size and delivery were never reported.
      { vendorId: 'VN-104', allocatedCompletes: null, cpi: null, from: 0, gross: [], rejected: [], traffic: null },
    ],
    commitments: [
      { commitmentId: 'CM-2602-01', vendorId: 'VN-101', quotaCellId: null, additionalValidCompletes: 120, deliverBy: '2026-12-05T12:00:00Z', cpi: 4.1, cpiBasis: 'VALID_COMPLETE', capacityBasis: 'INCREMENTAL', status: 'CONFIRMED', sourceNote: 'Confirmed by the vendor account manager by email.', updatedAt: '2026-12-02T15:00:00Z' },
      // Quoted per GROSS complete: a cost for valid completes needs a stated rejection assumption.
      { commitmentId: 'CM-2602-02', vendorId: 'VN-103', quotaCellId: null, additionalValidCompletes: 80, deliverBy: '2026-12-05T12:00:00Z', cpi: 4.6, cpiBasis: 'GROSS_COMPLETE', capacityBasis: 'INCREMENTAL', status: 'UNCONFIRMED', sourceNote: 'Verbal estimate; not confirmed in writing.', updatedAt: '2026-12-02T16:30:00Z' },
      { commitmentId: 'CM-2602-03', vendorId: 'VN-104', quotaCellId: null, additionalValidCompletes: null, deliverBy: null, cpi: null, capacityBasis: 'UNKNOWN', status: 'UNKNOWN', sourceNote: 'Capacity requested; no reply yet.', updatedAt: '2026-12-02T17:00:00Z' },
    ],
  },
  {
    scenario: 'DECLINING_INCIDENCE',
    project: {
      projectId: 'QP-2603', projectName: 'B2B Cloud Infrastructure Decision-Makers', clientName: 'Stratoform Systems',
      market: 'United States', marketCode: 'US', audience: 'IT decision-makers, 250+ employees', fieldworkStage: 'FULL_LAUNCH',
      targetSample: 400, expectedIncidencePct: 20, expectedLoiMinutes: 18, startAt: '2026-11-25T14:00:00Z',
      deadlineAt: '2026-12-10T22:00:00Z', currency: 'USD',
      // Soft launch ran for the first day; the first snapshot predates full launch.
      timezone: 'America/New_York', fullLaunchAt: '2026-11-26T14:00:00Z', clientDeliveryAt: '2026-12-15T22:00:00Z', clientCpi: null, budget: null,
    },
    times: daily('2026-11-26T13:00:00Z', 7),
    gross: [38, 74, 108, 140, 168, 193, 215],
    rejected: [0, 1, 2, 3, 4, 4, 5],
    incidence: [0.21, 0.2, 0.18, 0.15, 0.12, 0.1, 0.08],
    loi: [18.8, 18.9, 19.0, 19.1, 19.0, 19.1, 19.0],
    quotaGroups: [],
    quotaCompletes: {},
    vendors: [],
    commitments: [],
  },
  {
    scenario: 'QUOTA_IMBALANCE',
    project: {
      projectId: 'QP-2604', projectName: 'Snack Brand Health Monitor - Q4', clientName: 'Crispwell Foods',
      market: 'India', marketCode: 'IN', audience: 'Packaged snack buyers, 18+', fieldworkStage: 'FULL_LAUNCH',
      targetSample: 1200, expectedIncidencePct: 45, expectedLoiMinutes: 10, startAt: '2026-11-27T04:00:00Z',
      deadlineAt: '2026-12-08T18:00:00Z', currency: 'INR',
      timezone: 'Asia/Kolkata', clientDeliveryAt: '2026-12-11T18:00:00Z', clientCpi: 180, budget: 216000,
    },
    times: daily('2026-11-28T05:00:00Z', 6),
    gross: [150, 300, 445, 590, 730, 865],
    rejected: [3, 6, 9, 12, 15, 18],
    incidence: [0.46, 0.45, 0.44, 0.45, 0.46, 0.45],
    loi: [10.4, 10.3, 10.3, 10.2, 10.3, 10.3],
    quotaGroups: [
      marginal('age-band', 'Age band', 'Age band', [
        { cellId: 'A18_34', label: '18-34', target: 480 },
        { cellId: 'A35_54', label: '35-54', target: 480 },
        { cellId: 'A55P', label: '55+', target: 240 },
      ]),
      // A soft minimum on one segment only: not exhaustive, so it is never reconciled with the project total.
      marginal('metro', 'Metro minimum', 'City tier', [{ cellId: 'METRO', label: 'Metro cities', target: 700, enforcement: 'SOFT' }], { exhaustive: false }),
    ],
    quotaCompletes: {
      A18_34: [69, 139, 206, 273, 338, 400],
      A35_54: [60, 120, 178, 236, 291, 345],
      A55P: [18, 35, 52, 69, 86, 102],
      METRO: [90, 180, 268, 355, 438, 520],
    },
    vendors: [
      { vendorId: 'VN-102', allocatedCompletes: 700, cpi: 95, from: 3, gross: [354, 438, 519], rejected: [7, 9, 11], traffic: 0.46 },
      { vendorId: 'VN-104', allocatedCompletes: 500, cpi: 110, from: 3, gross: [236, 292, 346], rejected: [5, 6, 7], traffic: 0.44 },
    ],
    // Vendor-by-quota grain, latest snapshot only: who is delivering the lagging 55+ cell.
    byQuota: [
      { vendorId: 'VN-102', quotaCellId: 'A55P', gross: 72, rejected: 2 },
      { vendorId: 'VN-104', quotaCellId: 'A55P', gross: 33, rejected: 1 },
    ],
    commitments: [
      { commitmentId: 'CM-2604-01', vendorId: 'VN-104', quotaCellId: 'A55P', additionalValidCompletes: 60, deliverBy: '2026-12-07T18:00:00Z', cpi: 140, cpiBasis: 'VALID_COMPLETE', capacityBasis: 'INCREMENTAL', status: 'CONFIRMED', sourceNote: 'Confirmed for the 55+ cell at a higher CPI.', updatedAt: '2026-12-02T10:00:00Z' },
      { commitmentId: 'CM-2604-02', vendorId: 'VN-102', quotaCellId: 'A55P', additionalValidCompletes: 40, deliverBy: null, cpi: null, capacityBasis: 'UNKNOWN', status: 'UNCONFIRMED', sourceNote: 'Vendor believes it can reach more 55+ respondents; no date given.', updatedAt: '2026-12-02T11:15:00Z' },
    ],
  },
  {
    scenario: 'QUALITY_REJECTIONS',
    project: {
      projectId: 'QP-2605', projectName: 'Telehealth Usage and Attitudes', clientName: 'Meridia Health',
      market: 'United States', marketCode: 'US', audience: 'Adults with a telehealth visit in the past 12 months',
      fieldworkStage: 'FULL_LAUNCH', targetSample: 600, expectedIncidencePct: 40, expectedLoiMinutes: 14,
      startAt: '2026-11-25T12:00:00Z', deadlineAt: '2026-12-07T23:00:00Z', currency: 'USD',
      timezone: 'America/Chicago', clientDeliveryAt: '2026-12-10T23:00:00Z', clientCpi: 5.5, budget: 3300,
      // A project-level override, stricter than the global default of 10%.
      ruleOverrides: { 'rejection.atRiskRatePct': 8 },
    },
    times: daily('2026-11-26T12:00:00Z', 7),
    gross: [80, 165, 250, 330, 405, 470, 530],
    // A quality review between snapshots 5 and 6 confirmed 70 rejections: net valid FELL by 5.
    rejected: [2, 6, 12, 20, 30, 100, 108],
    // Completes waiting for a quality decision. Reported from snapshot 5; unknown before that.
    pending: [null, null, null, null, 64, 18, 26],
    incidence: [0.41, 0.4, 0.4, 0.39, 0.4, 0.41, 0.4],
    loi: [11.6, 11.4, 11.2, 11.1, 11.0, 11.0, 11.0],
    // Phase 2: an interlocked partition with one cell far behind. The cells sum to net valid
    // at every snapshot, and three cells fall with the quality review (reopened requirements).
    quotaGroups: [
      {
        groupId: 'gender-age', name: 'Gender x Age', kind: 'INTERLOCKED', dimensions: ['Gender', 'Age'], mutuallyExclusive: true, exhaustive: true,
        cells: [
          { cellId: 'F_18_44', label: 'Female, 18-44', attributes: { Gender: 'Female', Age: '18-44' }, target: 150, enforcement: 'HARD' },
          { cellId: 'F_45P', label: 'Female, 45+', attributes: { Gender: 'Female', Age: '45+' }, target: 150, enforcement: 'HARD' },
          { cellId: 'M_18_44', label: 'Male, 18-44', attributes: { Gender: 'Male', Age: '18-44' }, target: 150, enforcement: 'HARD' },
          { cellId: 'M_45P', label: 'Male, 45+', attributes: { Gender: 'Male', Age: '45+' }, target: 150, enforcement: 'HARD' },
        ],
      },
    ],
    quotaCompletes: {
      F_18_44: [22, 45, 68, 89, 108, 107, 122],
      F_45P: [20, 42, 63, 82, 99, 98, 113],
      M_18_44: [12, 22, 29, 34, 38, 35, 41],
      M_45P: [24, 50, 78, 105, 130, 130, 146],
    },
    vendors: [
      { vendorId: 'VN-103', allocatedCompletes: 350, cpi: 3.1, from: 4, gross: [236, 274, 310], rejected: [22, 86, 92], pending: [52, 14, 21], traffic: 0.41 },
      { vendorId: 'VN-101', allocatedCompletes: 250, cpi: 3.4, from: 4, gross: [169, 196, 220], rejected: [8, 14, 16], pending: [12, 4, 5], traffic: 0.39 },
    ],
    // Phase 2: a CONFIRMED commitment that is NOT incremental. The vendor confirms it will finish its
    // remaining allocation: normal delivery that the baseline pace already projects, never added to it.
    commitments: [
      { commitmentId: 'CM-2605-01', vendorId: 'VN-101', quotaCellId: null, additionalValidCompletes: 40, deliverBy: '2026-12-06T12:00:00Z', cpi: 3.4, cpiBasis: 'VALID_COMPLETE', capacityBasis: 'INCLUDED_IN_BASELINE', status: 'CONFIRMED', sourceNote: 'Vendor confirms it will complete its remaining allocation on the current schedule.', updatedAt: '2026-12-02T09:00:00Z' },
    ],
  },
  {
    scenario: 'STALE_DATA',
    project: {
      projectId: 'QP-2606', projectName: 'Streaming Bundle Pricing Test', clientName: 'Lumenplay Media',
      market: 'Brazil', marketCode: 'BR', audience: 'Paid video streaming subscribers', fieldworkStage: 'FULL_LAUNCH',
      targetSample: 700, expectedIncidencePct: 30, expectedLoiMinutes: 16, startAt: '2026-11-22T11:00:00Z',
      deadlineAt: '2026-12-11T21:00:00Z', currency: 'BRL',
      timezone: 'America/Sao_Paulo', clientDeliveryAt: null, clientCpi: 14, budget: null,
    },
    times: daily('2026-11-23T11:00:00Z', 7),
    gross: [55, 112, 170, 226, 284, 340, 398],
    rejected: [1, 2, 4, 6, 8, 10, 12],
    incidence: [0.31, 0.3, 0.3, 0.29, 0.3, 0.3, 0.29],
    // LOI was not reported in the last three snapshots: unknown, not zero.
    loi: [16.5, 16.4, 16.4, 16.3, null, null, null],
    // The source platform also reports its own incidence figure. It is kept separate from the calculated one.
    reportedIncidence: [31.4, 30.8, 30.5, 30.1, 30.2, 30.1, 29.9],
    quotaGroups: [],
    quotaCompletes: {},
    vendors: [],
    commitments: [],
  },
  {
    scenario: 'SOFT_LAUNCH_REVIEW',
    project: {
      projectId: 'QP-2607', projectName: 'Luxury Travel Segmentation', clientName: 'Aurelle Voyages',
      market: 'United Arab Emirates', marketCode: 'AE', audience: 'Affluent leisure travellers', fieldworkStage: 'SOFT_LAUNCH',
      targetSample: 600, expectedIncidencePct: 15, expectedLoiMinutes: 12, startAt: '2026-12-02T06:00:00Z',
      deadlineAt: '2026-12-16T18:00:00Z', currency: 'AED',
      timezone: 'Asia/Dubai', clientDeliveryAt: '2026-12-20T18:00:00Z', clientCpi: null, budget: null,
      // Soft launch is watched closely: an update is expected every 8 hours.
      expectedUpdateIntervalHours: 8,
    },
    times: ['2026-12-02T14:00:00Z', '2026-12-02T22:00:00Z', '2026-12-03T06:00:00Z'],
    gross: [14, 31, 52],
    rejected: [0, 1, 2],
    incidence: [0.1, 0.1, 0.1],
    loi: [19.8, 19.6, 19.5],
    quotaGroups: [],
    quotaCompletes: {},
    vendors: [],
    commitments: [],
  },
  {
    scenario: 'COMPLETED',
    project: {
      projectId: 'QP-2608', projectName: 'Grocery Delivery Concept Test', clientName: 'Basketly',
      market: 'Australia', marketCode: 'AU', audience: 'Main household grocery shoppers', fieldworkStage: 'COMPLETED',
      targetSample: 500, expectedIncidencePct: 50, expectedLoiMinutes: 8, startAt: '2026-11-12T22:00:00Z',
      deadlineAt: '2026-11-24T12:00:00Z', currency: 'AUD',
      timezone: 'Australia/Sydney', clientDeliveryAt: '2026-11-27T12:00:00Z', clientCpi: 3.8, budget: 1900,
      // The source establishes that every over-quota respondent had qualified, so Policy B applies.
      incidencePolicy: 'POLICY_B', closedAt: '2026-11-23T22:00:00Z',
    },
    times: ['2026-11-14T22:00:00Z', '2026-11-16T22:00:00Z', '2026-11-18T22:00:00Z', '2026-11-20T22:00:00Z',
      '2026-11-22T22:00:00Z', '2026-11-23T22:00:00Z'],
    gross: [90, 210, 330, 440, 510, 530],
    rejected: [2, 5, 8, 12, 16, 18],
    incidence: [0.51, 0.5, 0.5, 0.49, 0.5, 0.5],
    loi: [8.3, 8.2, 8.2, 8.2, 8.2, 8.2],
    qualifiedOverQuotas: true,
    // Phase 2: the total target was covered (512 of 500) but the hard 18-34 cell closed 12 short.
    quotaGroups: [
      marginal('age', 'Age', 'Age', [
        { cellId: 'A18_34', label: '18-34', target: 150 },
        { cellId: 'A35_54', label: '35-54', target: 200 },
        { cellId: 'A55P', label: '55+', target: 150 },
      ]),
    ],
    quotaCompletes: {
      A18_34: [22, 50, 78, 104, 125, 138],
      A35_54: [38, 90, 140, 186, 212, 214],
      A55P: [28, 65, 104, 138, 157, 160],
    },
    vendors: [],
    commitments: [],
  },
];

/** Fictional sample vendors. */
const VENDORS = [
  { vendorId: 'VN-101', vendorName: 'Panelwise Global' },
  { vendorId: 'VN-102', vendorName: 'OpinionGrid' },
  { vendorId: 'VN-103', vendorName: 'SampleHarbor' },
  { vendorId: 'VN-104', vendorName: 'Respondia Research Panels' },
];

const METRIC_DEFINITIONS = {
  counts: 'All observation counts are CUMULATIVE since fieldwork start, in respondents. Observations are never added together.',
  grains: 'Project snapshots, quota observations, vendor observations and vendor-by-quota observations are separate grains. They are never summed with each other.',
  snapshotAt: 'When the source observed the counts (UTC).',
  recordedAt: 'When this service stored the observation (UTC, real server time).',
  starts: 'Respondents who entered the survey. starts >= grossCompletes + terminates + overQuotas + dropouts + technicalFailures; the difference is respondents still in progress, exact only when every one of those counts is reported.',
  grossCompletes: 'Respondents who reached the end of the survey, before quality review.',
  rejectedCompletes: 'Gross completes CONFIRMED as rejected by quality review. Cumulative; can rise sharply after a review batch.',
  pendingReviewCompletes: 'Gross completes waiting for a quality decision. Not deducted from net valid completes. null = not reported.',
  netValidCompletes: 'grossCompletes - rejectedCompletes. Can fall between snapshots.',
  terminates: 'Respondents screened out as not qualifying (screening terminates).',
  overQuotas: 'Respondents turned away because a quota cell was full. Whether they had qualified is only known when qualifiedOverQuotas is reported.',
  qualifiedOverQuotas: 'Over-quota respondents the source establishes had qualified. null = not established.',
  dropouts: 'Respondents who abandoned the survey before completing.',
  technicalFailures: 'Respondents lost to a technical failure. null = not reported.',
  medianLoiMinutes: 'Median length of interview of gross completes to date, in minutes. null = not reported by the source.',
  reportedIncidencePct: 'Incidence as reported by the source platform, kept separate from the calculated incidence. null = not reported.',
  incidencePolicyA: 'Completes / (Completes + Screening Terminates). Default.',
  incidencePolicyB: '(Completes + Qualified Over-Quotas) / (Completes + Qualified Over-Quotas + Screening Terminates). Only when the source establishes qualification.',
  conversionRate: 'Completes / Starts. A different measure from incidence.',
  quotaObservation: 'Net valid completes of ONE quota cell at one time. Cells of different quota groups overlap and are never added together.',
};

const SEED_SOURCE = Object.freeze({ kind: 'SEED', importId: null, requestId: null, recordedBy: 'seed' });
// The seed records each observation as stored 20 minutes after the source observed it.
const recordedAfter = (at) => iso(Date.parse(at) + 20 * 60000);

/**
 * The synthetic dataset. Without options it is the fixture, as of FIXTURE_REFERENCE_TIME.
 * With { referenceTime } it is the same story with every timestamp moved by the same offset.
 * @param {{ referenceTime?: string }} [options]
 */
function buildSeed(options = {}) {
  const referenceTime = options.referenceTime ?? FIXTURE_REFERENCE_TIME;
  const deltaMs = referenceShiftMs(referenceTime);
  const fixture = buildFixture();
  return deltaMs === 0 ? fixture : shiftTimestamps(fixture, deltaMs);
}

/** The demo workspace seed: the fixture story as of DEMO_REFERENCE_TIME. */
function buildDemoSeed(referenceTime = DEMO_REFERENCE_TIME) {
  return buildSeed({ referenceTime });
}

function buildFixture() {
  const random = createRandom(SEED);
  const projects = [];
  const snapshots = [];
  const quotaObservations = [];
  const allocations = [];
  const vendorObservations = [];
  const commitments = [];
  let quotaSeq = 0;
  let vendorSeq = 0;
  const nextQuotaId = () => `QO-${String(++quotaSeq).padStart(5, '0')}`;
  const nextVendorId = () => `VO-${String(++vendorSeq).padStart(5, '0')}`;

  for (const s of SCENARIOS) {
    const count = s.times.length;
    const id = s.project.projectId;
    for (const key of ['gross', 'rejected', 'incidence', 'loi']) {
      if (s[key].length !== count) throw new Error(`${id}: ${key} has ${s[key].length} entries, expected ${count}`);
    }
    let terminates = 0;
    let overQuotas = 0;
    let dropouts = 0;
    let starts = 0;
    let previousGross = 0;
    const traffic = [];

    for (let i = 0; i < count; i++) {
      const completesDelta = s.gross[i] - previousGross;
      previousGross = s.gross[i];
      const jitter = 1 + (random() - 0.5) * 0.04; // +/- 2%
      const terminatesDelta = Math.round(completesDelta * ((1 - s.incidence[i]) / s.incidence[i]) * jitter);
      const overQuotaDelta = Math.round(completesDelta * (0.03 + random() * 0.03));
      const entered = completesDelta + terminatesDelta + overQuotaDelta;
      const dropoutDelta = Math.round(entered * (0.06 + random() * 0.04));
      terminates += terminatesDelta;
      overQuotas += overQuotaDelta;
      dropouts += dropoutDelta;
      const inProgress = s.project.fieldworkStage === 'COMPLETED' && i === count - 1 ? 0 : 3 + Math.floor(random() * 12);
      starts = Math.max(starts, s.gross[i] + terminates + overQuotas + dropouts + inProgress);
      traffic.push({ starts, terminates, overQuotas, dropouts });

      snapshots.push({
        projectId: id,
        snapshotId: `${id}-S${String(i + 1).padStart(2, '0')}`,
        snapshotAt: s.times[i],
        counting: 'CUMULATIVE',
        starts,
        grossCompletes: s.gross[i],
        rejectedCompletes: s.rejected[i],
        pendingReviewCompletes: s.pending ? s.pending[i] : null,
        terminates,
        overQuotas,
        qualifiedOverQuotas: s.qualifiedOverQuotas ? overQuotas : null,
        dropouts,
        technicalFailures: null,
        medianLoiMinutes: s.loi[i],
        reportedIncidencePct: s.reportedIncidence ? s.reportedIncidence[i] : null,
        recordedAt: recordedAfter(s.times[i]),
        source: { ...SEED_SOURCE },
        status: 'ACTIVE',
        corrects: null,
        supersededBy: null,
      });

      for (const [cellId, series] of Object.entries(s.quotaCompletes)) {
        if (series.length !== count) throw new Error(`${id}: quota cell ${cellId} has ${series.length} entries, expected ${count}`);
        quotaObservations.push({
          observationId: nextQuotaId(), grain: 'QUOTA', projectId: id, cellId, observedAt: s.times[i], validCompletes: series[i],
          recordedAt: recordedAfter(s.times[i]), source: { ...SEED_SOURCE }, status: 'ACTIVE', corrects: null, supersededBy: null,
        });
      }
    }

    for (const v of s.vendors) {
      allocations.push({
        allocationId: `${id}:${v.vendorId}`, projectId: id, vendorId: v.vendorId, allocatedCompletes: v.allocatedCompletes,
        cpi: v.cpi, currency: v.cpi === null ? null : s.project.currency, cpiBasis: v.cpi === null ? null : v.cpiBasis === undefined ? 'VALID_COMPLETE' : v.cpiBasis, status: 'ACTIVE',
        recordedAt: recordedAfter(s.project.startAt), source: { ...SEED_SOURCE },
      });
      v.gross.forEach((gross, k) => {
        const i = v.from + k;
        // A vendor that reports traffic gets terminates in line with its own incidence; others stay unknown.
        const terminatesV = v.traffic === null ? null : Math.round(gross * ((1 - v.traffic) / v.traffic));
        const dropoutsV = v.traffic === null ? null : Math.round((gross + terminatesV) * 0.08);
        vendorObservations.push({
          observationId: nextVendorId(), grain: 'VENDOR', counting: 'CUMULATIVE', projectId: id, vendorId: v.vendorId, quotaCellId: null,
          observedAt: s.times[i],
          starts: v.traffic === null ? null : gross + terminatesV + dropoutsV + 4,
          grossCompletes: gross,
          rejectedCompletes: v.rejected[k],
          pendingReviewCompletes: v.pending ? v.pending[k] : null,
          terminates: terminatesV,
          overQuotas: null,
          qualifiedOverQuotas: null,
          dropouts: dropoutsV,
          reportedIncidencePct: null,
          medianLoiMinutes: null,
          cpi: v.cpi,
          currency: v.cpi === null ? null : s.project.currency,
          recordedAt: recordedAfter(s.times[i]), source: { ...SEED_SOURCE }, status: 'ACTIVE', corrects: null, supersededBy: null,
        });
      });
    }
    for (const q of s.byQuota || []) {
      const at = s.times[count - 1];
      vendorObservations.push({
        observationId: nextVendorId(), grain: 'VENDOR_QUOTA', counting: 'CUMULATIVE', projectId: id, vendorId: q.vendorId, quotaCellId: q.quotaCellId,
        observedAt: at, starts: null, grossCompletes: q.gross, rejectedCompletes: q.rejected, pendingReviewCompletes: null, terminates: null,
        overQuotas: null, qualifiedOverQuotas: null, dropouts: null, reportedIncidencePct: null, medianLoiMinutes: null, cpi: null, currency: null,
        recordedAt: recordedAfter(at), source: { ...SEED_SOURCE }, status: 'ACTIVE', corrects: null, supersededBy: null,
      });
    }
    for (const c of s.commitments) {
      commitments.push({
        commitmentId: c.commitmentId, vendorId: c.vendorId, projectId: id, quotaCellId: c.quotaCellId, additionalValidCompletes: c.additionalValidCompletes,
        deliverBy: c.deliverBy, cpi: c.cpi, currency: c.cpi === null ? null : s.project.currency, cpiBasis: c.cpiBasis ?? null, capacityBasis: c.capacityBasis ?? null, status: c.status, sourceNote: c.sourceNote,
        updatedAt: c.updatedAt, recordedAt: recordedAfter(c.updatedAt), source: { ...SEED_SOURCE },
      });
    }

    const stage = s.project.fieldworkStage;
    const fullLaunchAt = stage === 'SOFT_LAUNCH' ? null : s.project.fullLaunchAt ?? s.project.startAt;
    const closedAt = s.project.closedAt ?? null;
    const softLaunchFirst = fullLaunchAt !== null && fullLaunchAt !== s.project.startAt;
    const stageHistory = [];
    const record = (name, effectiveAt) => stageHistory.push({ stage: name, effectiveAt, recordedAt: recordedAfter(effectiveAt), recordedBy: 'seed' });
    if (stage === 'SOFT_LAUNCH' || softLaunchFirst) record('SOFT_LAUNCH', s.project.startAt);
    if (fullLaunchAt !== null) record('FULL_LAUNCH', fullLaunchAt);
    if (closedAt !== null) record('COMPLETED', closedAt);

    projects.push({
      projectId: id,
      projectName: s.project.projectName,
      clientName: s.project.clientName,
      market: s.project.market,
      marketCode: s.project.marketCode,
      audience: s.project.audience,
      fieldworkStage: stage,
      targetSample: s.project.targetSample,
      expectedIncidencePct: s.project.expectedIncidencePct,
      incidencePolicy: s.project.incidencePolicy ?? 'POLICY_A',
      expectedLoiMinutes: s.project.expectedLoiMinutes,
      currency: s.project.currency,
      clientCpi: s.project.clientCpi,
      budget: s.project.budget,
      startAt: s.project.startAt,
      fullLaunchAt,
      deadlineAt: s.project.deadlineAt,
      clientDeliveryAt: s.project.clientDeliveryAt,
      timezone: s.project.timezone,
      expectedUpdateIntervalHours: s.project.expectedUpdateIntervalHours ?? RULES.freshness.expectedUpdateIntervalHours,
      overDeliveryTolerancePct: RULES.overDelivery.tolerancePct,
      countingConvention: 'CUMULATIVE',
      ruleOverrides: s.project.ruleOverrides ?? null,
      quotaGroups: s.quotaGroups,
      closedAt,
      scenario: s.scenario,
      rulesVersion: RULES.version,
      registeredAt: recordedAfter(s.project.startAt),
      registeredBy: 'seed',
      source: { ...SEED_SOURCE },
      stageHistory,
    });
  }

  const usedVendors = new Set(allocations.map((a) => a.vendorId));
  // A deep copy: constants such as the quota group definitions are shared between calls
  // otherwise, so changing one seed would change every later one in the same process.
  return structuredClone({
    schemaVersion: SCHEMA_VERSION,
    datasetId: 'quotapilot-synthetic-phase1',
    synthetic: true,
    notice: 'Synthetic demonstration data. Clients, projects, vendors and figures are fictional.',
    seed: SEED,
    referenceTime: REFERENCE_TIME,
    revision: 0,
    metricDefinitions: METRIC_DEFINITIONS,
    projects,
    snapshots,
    quotaObservations,
    vendors: VENDORS.filter((v) => usedVendors.has(v.vendorId)).map((v) => ({ ...v, recordedAt: recordedAfter('2026-11-12T22:00:00Z'), source: { ...SEED_SOURCE } })),
    allocations,
    vendorObservations,
    commitments,
    softLaunchReviews: [],
    imports: [],
    usedGrants: [],
    auditEvents: [],
  });
}

/** The test fixture seed (FIXTURE_REFERENCE_TIME). */
const SEED_FILE = path.join(__dirname, '..', 'data', 'seed.json');
/** The demo workspace seed (DEMO_REFERENCE_TIME): served in demo mode until the workspace is first saved. */
const DEMO_SEED_FILE = path.join(__dirname, '..', 'data', 'demo-seed.json');

if (require.main === module) {
  const { validateStoreDocument } = require('../src/store');
  for (const [file, dataset] of [[SEED_FILE, buildSeed()], [DEMO_SEED_FILE, buildDemoSeed()]]) {
    const problems = validateStoreDocument(dataset);
    if (problems.length > 0) {
      console.error(`The generated seed is not valid:\n  ${problems.join('\n  ')}`);
      process.exit(1);
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(dataset, null, 2)}\n`);
    console.log(`Wrote ${dataset.projects.length} projects, ${dataset.snapshots.length} snapshots, ${dataset.quotaObservations.length} quota observations and ${dataset.vendorObservations.length} vendor observations to data/${path.basename(file)} (reference time ${dataset.referenceTime})`);
  }
}

module.exports = {
  buildSeed, buildDemoSeed, shiftTimestamps, referenceShiftMs,
  SEED_FILE, DEMO_SEED_FILE, SEED, REFERENCE_TIME, FIXTURE_REFERENCE_TIME, DEMO_REFERENCE_TIME,
};
