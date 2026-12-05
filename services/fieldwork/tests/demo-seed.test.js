/**
 * The demo workspace seed: the fixture story moved, as one, to the demo reference time.
 *
 * The fixture (tools/build-seed.js, 3 December 2026 09:00 UTC) stays the reference of every other
 * test. The demo seed moves every synthetic timestamp by the same offset, so every operational
 * figure, risk, forecast and recovery outcome is the same; only calendar labels move.
 */
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import seedModule from '../tools/build-seed.js';
import storeModule from '../src/store.js';
import analytics from '../src/analytics.js';
import performance from '../src/performance.js';
import recovery from '../src/recovery.js';
import rulesModule from '../src/rules.js';
import { createHarness } from './helpers/harness.js';

const { RULES } = rulesModule;
const { buildSeed, buildDemoSeed, referenceShiftMs, DEMO_SEED_FILE, FIXTURE_REFERENCE_TIME, DEMO_REFERENCE_TIME } = seedModule;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const SHIFT_MS = Date.parse('2026-12-05T05:00:00Z') - Date.parse('2026-12-03T09:00:00Z');
const shiftIso = (text) => new Date(Date.parse(text) + SHIFT_MS).toISOString().replace('.000Z', 'Z');
/** Moves every timestamp in a value, including timestamps quoted inside prose, by the demo offset. */
function shifted(value) {
  if (typeof value === 'string') return value.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z/g, (t) => shiftIso(t));
  if (Array.isArray(value)) return value.map(shifted);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shifted(v)]));
  return value;
}

let h = null;
afterEach(() => {
  h?.cleanup();
  h = null;
});

/** Reads a method's data from a store holding the dataset, in demo mode (the dataset's own reference clock). */
function readsOf(dataset) {
  h?.cleanup();
  h = createHarness({ mode: null, writes: false, seed: dataset });
  return (method, ...args) => {
    const envelope = h.read(method, ...args);
    expect(envelope.ok).toBe(true);
    return envelope.data;
  };
}

describe('demo seed', () => {
  it('keeps the fixture reference time and moves the demo to 5 December 2026, 05:00 UTC', () => {
    expect(FIXTURE_REFERENCE_TIME).toBe('2026-12-03T09:00:00Z');
    expect(DEMO_REFERENCE_TIME).toBe('2026-12-05T05:00:00Z');
    expect(buildSeed().referenceTime).toBe(FIXTURE_REFERENCE_TIME);
    expect(buildDemoSeed().referenceTime).toBe(DEMO_REFERENCE_TIME);
  });

  it('matches the committed demo seed file, which is valid and synthetic', () => {
    const committed = JSON.parse(fs.readFileSync(DEMO_SEED_FILE, 'utf8'));
    expect(committed).toEqual(buildDemoSeed());
    expect(storeModule.validateStoreDocument(committed)).toEqual([]);
    expect(committed.synthetic).toBe(true);
    // Nothing genuine is in a seed: no audit events, grants or recorded actions to rewrite.
    expect(committed).toMatchObject({ revision: 0, auditEvents: [], usedGrants: [], imports: [] });
    expect(committed.recoveryActions).toBeUndefined();
  });

  it('moves every synthetic timestamp by one offset and changes nothing else', () => {
    const fixture = buildSeed();
    const demo = buildDemoSeed();
    let timestamps = 0;
    const walk = (a, b, where) => {
      if (typeof a === 'string' && ISO.test(a)) {
        timestamps += 1;
        expect(b, where).toBe(shiftIso(a));
      } else if (a !== null && typeof a === 'object') {
        expect(Object.keys(b).sort(), where).toEqual(Object.keys(a).sort());
        for (const key of Object.keys(a)) walk(a[key], b[key], `${where}.${key}`);
      } else {
        expect(b, where).toEqual(a);
      }
    };
    walk(fixture, demo, 'seed');
    expect(timestamps).toBeGreaterThan(400);
    // Historical order is kept: observations of each project stay in the same order.
    const order = (d) => d.snapshots.map((s) => s.snapshotId);
    expect(order(demo)).toEqual(order(fixture));
  });

  it('keeps every demonstration invariant at the demo reference time', () => {
    const read = readsOf(buildDemoSeed());
    const overview = read('getPortfolioOverview');
    expect(overview.referenceTime).toBe('2026-12-05T05:00:00Z');
    expect(overview.activeProjectCount).toBe(7);
    expect(overview.sample).toMatchObject({ totalTargetSample: 5300, netValidCompletes: 3025, outstandingSample: 2275 });
    expect(overview.needsAttentionCount).toBe(4);
    expect(overview.freshness.counts).toEqual({ FRESH: 6, OVERDUE: 0, STALE: 1, NO_DATA: 0 });

    const qp2602 = read('getRecoveryOptions', 'QP-2602');
    const baseline2602 = qp2602.candidates.find((c) => c.candidateId === 'BASELINE');
    expect(baseline2602.result.aggregate.baselineShortfall).toBe(231);

    const quota2604 = read('getQuotaIntelligence', 'QP-2604');
    expect(JSON.stringify(quota2604)).toContain('"cellId":"A55P","label":"55+","status":"CRITICAL","target":240,"validCompletes":102,"remainingSample":138,"projectedShortfall":49');

    const qp2604 = read('getRecoveryOptions', 'QP-2604');
    const outcomes = (r) => Object.fromEntries(r.candidates.map((c) => [c.candidateId, c.result.outcome.status]));
    expect(outcomes(qp2602)).toEqual({ BASELINE: 'INFEASIBLE', CONFIRMED_CAPACITY: 'INFEASIBLE', LOWEST_KNOWN_COST: 'INFEASIBLE', DEADLINE_EXTENSION: 'FEASIBLE_IF_APPROVED' });
    expect(outcomes(qp2604)).toEqual({ BASELINE: 'INFEASIBLE', CONFIRMED_CAPACITY: 'FEASIBLE_PENDING_BUDGET', LOWEST_KNOWN_COST: 'FEASIBLE_PENDING_BUDGET', HIGHEST_SUPPORTED_DELIVERY: 'FEASIBLE_PENDING_BUDGET' });
    const targeted = qp2604.candidates.find((c) => c.candidateId === 'LOWEST_KNOWN_COST');
    expect(targeted.result.cost).toMatchObject({ currency: 'INR', totalCost: 6860 });
    const baseline2604 = qp2604.candidates.find((c) => c.candidateId === 'BASELINE');
    expect(baseline2604.result.aggregate.remainingShortfallConfirmed).toBe(0);
    expect(baseline2604.result.quota.cells.filter((c) => c.remainingShortfallConfirmed > 0).map((c) => [c.cellId, c.remainingShortfallConfirmed])).toEqual([['A55P', 49]]);
  });

  it('gives the same operational results as the fixture, moved by the same offset', () => {
    // The backend's own pure functions, as the service calls them, without re-reading a store file
    // for every call. Local calendar-day reporting is left out: its day labels and boundaries move
    // with the calendar (stated in docs/DEVELOPMENT_PROGRESS.md).
    const collect = (dataset) => {
      const now = Date.parse(dataset.referenceTime);
      const out = {
        overview: performance.buildPortfolioOverview(dataset, now, RULES),
        projects: performance.buildPrioritisedProjects(dataset, now, RULES),
        intelligence: analytics.buildPortfolioIntelligence(dataset, now, analytics.parsePortfolioFilters({}).filters),
        vendors: analytics.buildPortfolioVendors(dataset, now),
      };
      for (const project of dataset.projects) {
        const id = project.projectId;
        out[`performance:${id}`] = performance.performanceOf(dataset, project, now, RULES);
        out[`quota:${id}`] = analytics.buildQuotaIntelligence(dataset, project, now);
        out[`vendor:${id}`] = analytics.buildVendorIntelligence(dataset, project, now);
        out[`quality:${id}`] = analytics.buildQualityIntelligence(dataset, project, now);
        out[`forecast:${id}`] = analytics.buildDeliveryForecast(dataset, project, now);
        const options = recovery.buildRecoveryOptions(dataset, project, now);
        out[`recovery:${id}`] = options;
        (options.candidates || []).forEach((candidate, i) => {
          // A candidate that needs more data has no scenario to simulate.
          if (!candidate.scenario) return;
          const parsed = recovery.parseScenario(candidate.scenario, dataset);
          expect(parsed.errors ?? []).toEqual([]);
          out[`simulate:${id}:${i}`] = recovery.simulate(dataset, parsed.scenario, now);
        });
      }
      return JSON.parse(JSON.stringify(out));
    };
    const fixture = collect(buildSeed());
    const demo = collect(buildDemoSeed());
    expect(Object.keys(demo)).toEqual(Object.keys(fixture));
    expect(Object.keys(fixture).filter((k) => k.startsWith('simulate:'))).toHaveLength(14);
    for (const key of Object.keys(fixture)) expect(demo[key], key).toEqual(shifted(fixture[key]));
  });

  it('refuses a reference time that is not a whole-minute ISO 8601 UTC time', () => {
    for (const bad of ['2026-12-05', '2026-12-05T05:00:00+05:30', '2026-12-05T05:00:30Z', 'tomorrow', null]) {
      expect(() => referenceShiftMs(bad)).toThrow();
    }
    expect(referenceShiftMs(FIXTURE_REFERENCE_TIME)).toBe(0);
  });
});
