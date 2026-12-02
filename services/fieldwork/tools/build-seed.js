'use strict';
/**
 * Builds the reproducible synthetic fieldwork dataset.
 *
 * Everything is SYNTHETIC: fictional clients, projects and figures. No respondent-level
 * or confidential data. The delivery story of each project (cumulative gross and rejected
 * completes) is authored by hand below; traffic outcomes (terminates, over-quotas,
 * dropouts, starts) and LOI jitter are derived with a seeded PRNG, so the same seed
 * always gives byte-identical output.
 *
 *   node tools/build-seed.js          writes data/seed.json
 *   require('./build-seed').buildSeed()   returns the dataset object
 */
const fs = require('node:fs');
const path = require('node:path');

const SEED = 20261205;
const REFERENCE_TIME = '2026-12-03T09:00:00Z';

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
  return Array.from({ length: count }, (_, i) => new Date(start + i * stepDays * 86400000).toISOString().replace('.000Z', 'Z'));
}

/**
 * Scenario definitions. `incidence` is the fraction qualifying in each interval
 * (interval i ends at snapshot i). `loi` is the cumulative observed median LOI in
 * minutes, or null where the source did not report it.
 */
const SCENARIOS = [
  {
    scenario: 'HEALTHY',
    project: {
      projectId: 'QP-2601', projectName: 'Retail Banking Satisfaction Tracker - Wave 4', clientName: 'Northbank Mutual',
      market: 'United Kingdom', marketCode: 'GB', audience: 'Current account holders, 18+', fieldworkStage: 'FULL_LAUNCH',
      targetSample: 1000, expectedIncidencePct: 35, expectedLoiMinutes: 12, startAt: '2026-11-26T08:00:00Z',
      deadlineAt: '2026-12-09T17:00:00Z', currency: 'GBP',
    },
    times: daily('2026-11-27T08:00:00Z', 7),
    gross: [95, 190, 280, 372, 468, 560, 655],
    rejected: [2, 5, 8, 11, 14, 17, 20],
    incidence: [0.36, 0.35, 0.35, 0.34, 0.36, 0.35, 0.35],
    loi: [12.6, 12.5, 12.4, 12.4, 12.3, 12.4, 12.4],
    quota: {
      dimension: 'Gender',
      cells: [{ cellId: 'F', label: 'Female', target: 500 }, { cellId: 'M', label: 'Male', target: 500 }],
      completes: { F: [47, 94, 138, 183, 230, 275, 322], M: [46, 91, 134, 178, 224, 268, 313] },
    },
  },
  {
    scenario: 'DEADLINE_PACE_SHORTFALL',
    project: {
      projectId: 'QP-2602', projectName: 'EV Purchase Intent Study', clientName: 'Voltaris Mobility',
      market: 'Germany', marketCode: 'DE', audience: 'New car intenders, next 24 months', fieldworkStage: 'FULL_LAUNCH',
      targetSample: 800, expectedIncidencePct: 25, expectedLoiMinutes: 15, startAt: '2026-11-24T08:00:00Z',
      deadlineAt: '2026-12-05T17:00:00Z', currency: 'EUR',
    },
    times: daily('2026-11-25T07:30:00Z', 9),
    gross: [70, 140, 205, 265, 318, 365, 410, 452, 492],
    rejected: [1, 3, 5, 7, 9, 11, 13, 15, 17],
    incidence: [0.26, 0.25, 0.25, 0.24, 0.24, 0.23, 0.24, 0.23, 0.23],
    loi: [15.9, 15.8, 15.9, 15.8, 15.7, 15.8, 15.8, 15.8, 15.8],
    quota: null,
  },
  {
    scenario: 'DECLINING_INCIDENCE',
    project: {
      projectId: 'QP-2603', projectName: 'B2B Cloud Infrastructure Decision-Makers', clientName: 'Stratoform Systems',
      market: 'United States', marketCode: 'US', audience: 'IT decision-makers, 250+ employees', fieldworkStage: 'FULL_LAUNCH',
      targetSample: 400, expectedIncidencePct: 20, expectedLoiMinutes: 18, startAt: '2026-11-25T14:00:00Z',
      deadlineAt: '2026-12-10T22:00:00Z', currency: 'USD',
    },
    times: daily('2026-11-26T13:00:00Z', 7),
    gross: [38, 74, 108, 140, 168, 193, 215],
    rejected: [0, 1, 2, 3, 4, 4, 5],
    incidence: [0.21, 0.2, 0.18, 0.15, 0.12, 0.1, 0.08],
    loi: [18.8, 18.9, 19.0, 19.1, 19.0, 19.1, 19.0],
    quota: null,
  },
  {
    scenario: 'QUOTA_IMBALANCE',
    project: {
      projectId: 'QP-2604', projectName: 'Snack Brand Health Monitor - Q4', clientName: 'Crispwell Foods',
      market: 'India', marketCode: 'IN', audience: 'Packaged snack buyers, 18+', fieldworkStage: 'FULL_LAUNCH',
      targetSample: 1200, expectedIncidencePct: 45, expectedLoiMinutes: 10, startAt: '2026-11-27T04:00:00Z',
      deadlineAt: '2026-12-08T18:00:00Z', currency: 'INR',
    },
    times: daily('2026-11-28T05:00:00Z', 6),
    gross: [150, 300, 445, 590, 730, 865],
    rejected: [3, 6, 9, 12, 15, 18],
    incidence: [0.46, 0.45, 0.44, 0.45, 0.46, 0.45],
    loi: [10.4, 10.3, 10.3, 10.2, 10.3, 10.3],
    quota: {
      dimension: 'Age band',
      cells: [
        { cellId: 'A18_34', label: '18-34', target: 480 },
        { cellId: 'A35_54', label: '35-54', target: 480 },
        { cellId: 'A55P', label: '55+', target: 240 },
      ],
      completes: {
        A18_34: [69, 139, 206, 273, 338, 400],
        A35_54: [60, 120, 178, 236, 291, 345],
        A55P: [18, 35, 52, 69, 86, 102],
      },
    },
  },
  {
    scenario: 'QUALITY_REJECTIONS',
    project: {
      projectId: 'QP-2605', projectName: 'Telehealth Usage and Attitudes', clientName: 'Meridia Health',
      market: 'United States', marketCode: 'US', audience: 'Adults with a telehealth visit in the past 12 months',
      fieldworkStage: 'FULL_LAUNCH', targetSample: 600, expectedIncidencePct: 40, expectedLoiMinutes: 14,
      startAt: '2026-11-25T12:00:00Z', deadlineAt: '2026-12-07T23:00:00Z', currency: 'USD',
    },
    times: daily('2026-11-26T12:00:00Z', 7),
    gross: [80, 165, 250, 330, 405, 470, 530],
    // A quality review between snapshots 5 and 6 confirmed 70 rejections: net valid FELL by 5.
    rejected: [2, 6, 12, 20, 30, 100, 108],
    incidence: [0.41, 0.4, 0.4, 0.39, 0.4, 0.41, 0.4],
    loi: [11.6, 11.4, 11.2, 11.1, 11.0, 11.0, 11.0],
    quota: null,
  },
  {
    scenario: 'STALE_DATA',
    project: {
      projectId: 'QP-2606', projectName: 'Streaming Bundle Pricing Test', clientName: 'Lumenplay Media',
      market: 'Brazil', marketCode: 'BR', audience: 'Paid video streaming subscribers', fieldworkStage: 'FULL_LAUNCH',
      targetSample: 700, expectedIncidencePct: 30, expectedLoiMinutes: 16, startAt: '2026-11-22T11:00:00Z',
      deadlineAt: '2026-12-11T21:00:00Z', currency: 'BRL',
    },
    times: daily('2026-11-23T11:00:00Z', 7),
    gross: [55, 112, 170, 226, 284, 340, 398],
    rejected: [1, 2, 4, 6, 8, 10, 12],
    incidence: [0.31, 0.3, 0.3, 0.29, 0.3, 0.3, 0.29],
    // LOI was not reported in the last three snapshots: unknown, not zero.
    loi: [16.5, 16.4, 16.4, 16.3, null, null, null],
    quota: null,
  },
  {
    scenario: 'SOFT_LAUNCH_REVIEW',
    project: {
      projectId: 'QP-2607', projectName: 'Luxury Travel Segmentation', clientName: 'Aurelle Voyages',
      market: 'United Arab Emirates', marketCode: 'AE', audience: 'Affluent leisure travellers', fieldworkStage: 'SOFT_LAUNCH',
      targetSample: 600, expectedIncidencePct: 15, expectedLoiMinutes: 12, startAt: '2026-12-02T06:00:00Z',
      deadlineAt: '2026-12-16T18:00:00Z', currency: 'AED',
    },
    times: ['2026-12-02T14:00:00Z', '2026-12-02T22:00:00Z', '2026-12-03T06:00:00Z'],
    gross: [14, 31, 52],
    rejected: [0, 1, 2],
    incidence: [0.1, 0.1, 0.1],
    loi: [19.8, 19.6, 19.5],
    quota: null,
  },
  {
    scenario: 'COMPLETED',
    project: {
      projectId: 'QP-2608', projectName: 'Grocery Delivery Concept Test', clientName: 'Basketly',
      market: 'Australia', marketCode: 'AU', audience: 'Main household grocery shoppers', fieldworkStage: 'COMPLETED',
      targetSample: 500, expectedIncidencePct: 50, expectedLoiMinutes: 8, startAt: '2026-11-12T22:00:00Z',
      deadlineAt: '2026-11-24T12:00:00Z', currency: 'AUD',
    },
    times: ['2026-11-14T22:00:00Z', '2026-11-16T22:00:00Z', '2026-11-18T22:00:00Z', '2026-11-20T22:00:00Z',
      '2026-11-22T22:00:00Z', '2026-11-23T22:00:00Z'],
    gross: [90, 210, 330, 440, 510, 530],
    rejected: [2, 5, 8, 12, 16, 18],
    incidence: [0.51, 0.5, 0.5, 0.49, 0.5, 0.5],
    loi: [8.3, 8.2, 8.2, 8.2, 8.2, 8.2],
    quota: null,
  },
];

const METRIC_DEFINITIONS = {
  counts: 'All snapshot counts are cumulative since fieldwork start, in respondents.',
  starts: 'Respondents who entered the survey. starts >= grossCompletes + terminates + overQuotas + dropouts; the difference is respondents still in progress at the snapshot.',
  grossCompletes: 'Respondents who reached the end of the survey, before quality review.',
  rejectedCompletes: 'Gross completes confirmed as rejected by quality review. Cumulative; can rise sharply after a review batch.',
  terminates: 'Respondents screened out as not qualifying.',
  overQuotas: 'Qualified respondents turned away because their quota cell was full.',
  dropouts: 'Respondents who abandoned the survey before completing.',
  medianLoiMinutes: 'Median length of interview of gross completes to date, in minutes. null = not reported by the source.',
  quotaCompletes: 'Net valid completes per quota cell of ONE quota dimension. null = quota data not tracked for the project.',
};

function buildSeed() {
  const random = createRandom(SEED);
  const projects = [];
  const snapshots = [];

  for (const s of SCENARIOS) {
    const count = s.times.length;
    for (const key of ['gross', 'rejected', 'incidence', 'loi']) {
      if (s[key].length !== count) throw new Error(`${s.project.projectId}: ${key} has ${s[key].length} entries, expected ${count}`);
    }
    let terminates = 0;
    let overQuotas = 0;
    let dropouts = 0;
    let starts = 0;
    let previousGross = 0;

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

      const quotaCompletes = s.quota
        ? Object.fromEntries(s.quota.cells.map((cell) => [cell.cellId, s.quota.completes[cell.cellId][i]]))
        : null;

      snapshots.push({
        projectId: s.project.projectId,
        snapshotId: `${s.project.projectId}-S${String(i + 1).padStart(2, '0')}`,
        snapshotAt: s.times[i],
        starts,
        grossCompletes: s.gross[i],
        rejectedCompletes: s.rejected[i],
        terminates,
        overQuotas,
        dropouts,
        medianLoiMinutes: s.loi[i],
        quotaCompletes,
        dataAvailability: {
          medianLoiMinutes: s.loi[i] === null ? 'NOT_REPORTED' : 'AVAILABLE',
          quotaCompletes: s.quota ? 'AVAILABLE' : 'NOT_TRACKED',
        },
      });
    }

    projects.push({
      ...s.project,
      scenario: s.scenario,
      quotaGroup: s.quota ? { dimension: s.quota.dimension, cells: s.quota.cells } : null,
      latestSnapshotAt: s.times[count - 1],
    });
  }

  return {
    schemaVersion: 1,
    datasetId: 'quotapilot-synthetic-phase0',
    synthetic: true,
    notice: 'Synthetic demonstration data. Clients, projects and figures are fictional.',
    seed: SEED,
    referenceTime: REFERENCE_TIME,
    metricDefinitions: METRIC_DEFINITIONS,
    projects,
    snapshots,
  };
}

const SEED_FILE = path.join(__dirname, '..', 'data', 'seed.json');

if (require.main === module) {
  const dataset = buildSeed();
  fs.mkdirSync(path.dirname(SEED_FILE), { recursive: true });
  fs.writeFileSync(SEED_FILE, `${JSON.stringify(dataset, null, 2)}\n`);
  console.log(`Wrote ${dataset.projects.length} projects and ${dataset.snapshots.length} snapshots to ${SEED_FILE}`);
}

module.exports = { buildSeed, SEED_FILE, SEED, REFERENCE_TIME };
