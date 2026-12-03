import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import actionsModule from '../src/actions.js';
import storeModule from '../src/store.js';
import serviceModule from '../index.js';
import rotateModule from '../tools/rotate-generation.js';
import { createHarness, freshSeed } from './helpers/harness.js';

const { FieldworkOperations } = serviceModule;

/**
 * Phase 3: internal recovery actions and the hardened approval boundary.
 *
 * Every test works on its own throw-away store. The approval checks are exercised through the
 * public mutation (FieldworkOperations.recordRecoveryAction), so they run where they run in
 * production: under the store's writer lock, in the same atomic save as the record.
 */

let h;
beforeEach(() => { h = createHarness(); });
afterEach(() => { h.cleanup(); });

const approvalId = () => crypto.randomBytes(18).toString('base64url');

/** The deadline-extension candidate of QP-2602, exactly as the recovery engine proposes it. */
function extensionCandidate() {
  const options = h.read('getRecoveryOptions', 'QP-2602');
  return options.data.candidates.find((c) => c.candidateId === 'DEADLINE_EXTENSION');
}

/** A proposal as the copilot prepares it: built from real tool results, nothing invented. */
function proposalInput(overrides = {}) {
  const candidate = extensionCandidate();
  const meta = h.read('getServiceHealth').meta;
  const sim = h.read('simulateRecoveryScenario', JSON.stringify(candidate.scenario)).data;
  return {
    projectId: 'QP-2602',
    actionType: 'REQUEST_DEADLINE_EXTENSION',
    description: 'Ask the client whether the fieldwork deadline can move by 72 hours.',
    parameters: { extensionHours: 72 },
    scenario: candidate.scenario,
    scenarioResult: actionsModule.scenarioDigest(sim),
    evidence: [
      { ref: 'E4.1', tool: 'simulateRecoveryScenario', label: 'Remaining shortfall with confirmed capacity', value: sim.aggregate.remainingShortfallConfirmed, unit: 'completes', observedAt: null },
      { ref: 'E2.3', tool: 'getDeliveryForecast', label: 'Baseline projected shortfall', value: 231, unit: 'completes', observedAt: '2026-12-03T07:30:00Z' },
    ],
    investigation: { investigationId: 'inv_unit-test-0001', mode: 'MOCK', question: 'Can this project recover without extending the deadline?' },
    sourceRevision: meta.revision,
    sourceGeneration: meta.storeGeneration,
    ...overrides,
  };
}

/** Previews a proposal and returns the canonical text the approval is bound to. */
function previewed(overrides = {}) {
  const preview = h.read('previewRecoveryAction', JSON.stringify(proposalInput(overrides)));
  expect(preview.ok, JSON.stringify(preview.error)).toBe(true);
  expect(preview.data.valid, JSON.stringify(preview.data.errors)).toBe(true);
  return preview.data;
}

/** The approval the trusted web server would issue for a previewed proposal. */
function approvalFor(preview, overrides = {}) {
  const now = Date.now();
  return {
    approvalId: approvalId(),
    operatorId: h.actor,
    expectedRevision: preview.store.revision,
    storeGeneration: preview.store.storeGeneration,
    issuedAtMs: now,
    expiresAtMs: now + 600_000,
    proposalSha256: preview.proposalSha256,
    ...overrides,
  };
}

function record(preview, approval, grantExtra = {}) {
  const args = [preview.proposalJson, JSON.stringify(approval)];
  return JSON.parse(FieldworkOperations.recordRecoveryAction(...args, h.grant('recordRecoveryAction', args, grantExtra)));
}

describe('store generation', () => {
  it('a store written before generations existed is valid and reports a derived generation that is not persisted', () => {
    const before = h.fingerprint();
    const health = h.read('getServiceHealth');
    expect(health.ok).toBe(true);
    expect(health.meta.storeGeneration).toMatch(/^legacy_[a-f0-9]{32}$/);
    expect(health.data.dataset.storeGeneration).toBe(health.meta.storeGeneration);
    expect(h.read('listProjects').meta.storeGeneration).toBe(health.meta.storeGeneration);
    expect(h.stored().storeGeneration).toBeUndefined();
    expect(h.fingerprint()).toBe(before);
  });

  it('the first saved change assigns a random generation, and later changes keep it', () => {
    const derived = h.read('getServiceHealth').meta.storeGeneration;
    const first = h.write('updateFieldworkStage', JSON.stringify({ projectId: 'QP-2607', fieldworkStage: 'FULL_LAUNCH', effectiveAt: '2026-12-03T08:00:00Z' }));
    expect(first.ok, JSON.stringify(first.error)).toBe(true);
    const assigned = h.stored().storeGeneration;
    expect(assigned).toMatch(/^gen_[0-9a-f-]{36}$/);
    expect(assigned).not.toBe(derived);
    expect(first.meta.storeGeneration).toBe(assigned);
    const second = h.write('recordSoftLaunchReview', JSON.stringify({ projectId: 'QP-2601', decision: 'GO', reason: 'Recorded for the test.' }));
    // Whatever the second change answers, the generation is the one assigned by the first.
    expect(second.meta.storeGeneration).toBe(assigned);
    expect(h.stored().storeGeneration).toBe(assigned);
  });

  it('replacing an unwritten store file changes its derived generation', async () => {
    const one = h.read('getServiceHealth').meta.storeGeneration;
    const document = h.stored();
    document.notice = `${document.notice} (restored copy)`;
    h.overwrite(document);
    expect(h.read('getServiceHealth').meta.storeGeneration).not.toBe(one);
  });

  it('rotating the generation changes nothing else and leaves the trail valid', () => {
    h.write('updateFieldworkStage', JSON.stringify({ projectId: 'QP-2607', fieldworkStage: 'FULL_LAUNCH', effectiveAt: '2026-12-03T08:00:00Z' }));
    const before = h.stored();
    expect(rotateModule.main([])).toBe(2);
    expect(h.stored().storeGeneration).toBe(before.storeGeneration);
    expect(rotateModule.main(['--confirm'])).toBe(0);
    const after = h.stored();
    expect(after.storeGeneration).not.toBe(before.storeGeneration);
    expect({ ...after, storeGeneration: null }).toEqual({ ...before, storeGeneration: null });
    expect(h.read('getAuditTrail', 'ALL').ok).toBe(true);
  });

  it('a wrong-typed generation is refused as an invalid store', () => {
    const document = freshSeed();
    document.storeGeneration = 42;
    h.overwrite(document);
    expect(h.read('getServiceHealth').error.code).toBe('DATA_INVALID');
  });
});

describe('previewing a proposed recovery action', () => {
  it('validates, simulates the scenario again and saves nothing', () => {
    const before = h.fingerprint();
    const preview = previewed();
    expect(preview.saved).toBe(false);
    expect(preview.proposal.actionType).toBe('REQUEST_DEADLINE_EXTENSION');
    expect(preview.proposalSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(storeModule.sha256(preview.proposalJson)).toBe(preview.proposalSha256);
    expect(preview.revalidation).toMatchObject({ simulated: true, matchesProposal: true });
    expect(preview.revalidation.outcome.status).toBe('FEASIBLE_IF_APPROVED');
    expect(preview.outstandingConditions.map((c) => c.code)).toEqual(['CLIENT_APPROVAL', 'BUDGET_CONFIRMATION']);
    // The client's approval and the commercial approval are external and still pending.
    expect(preview.requiredExternalApprovals.map((d) => `${d.kind}:${d.code}:${d.status}`)).toEqual(
      expect.arrayContaining(['CLIENT:DEADLINE_EXTENSION:PENDING', 'COMMERCIAL:INCREMENTAL_COST:PENDING']));
    expect(preview.wouldChange).toEqual({ recoveryActions: 1, fieldworkData: 'NOTHING' });
    expect(h.fingerprint()).toBe(before);
  });

  it('refuses unknown fields, unknown types, unknown references and missing evidence by name', () => {
    const problems = (overrides) => {
      const result = h.read('previewRecoveryAction', JSON.stringify(proposalInput(overrides)));
      expect(result.ok).toBe(true);
      expect(result.data.valid).toBe(false);
      expect(result.data.proposalJson).toBeNull();
      return result.data.errors.map((e) => `${e.field}:${e.code}`);
    };
    expect(problems({ approved: true })).toContain('approved:UNKNOWN_FIELD');
    expect(problems({ actionType: 'SEND_EMAIL' })).toContain('actionType:INVALID_OPTION');
    expect(problems({ projectId: 'QP-9999' })).toContain('projectId:UNKNOWN_PROJECT');
    expect(problems({ projectId: 'QP-2608', scenario: null, scenarioResult: null, actionType: 'ESCALATE_DELIVERY_RISK', parameters: {} })).toContain('projectId:PROJECT_CLOSED');
    expect(problems({ evidence: [] })).toContain('evidence:REQUIRED');
    expect(problems({ parameters: { extensionHours: 72, deadlineAt: '2026-12-08T17:00:00Z' } })).toContain('parameters.deadlineAt:UNKNOWN_FIELD');
    expect(problems({ parameters: {} })).toContain('parameters.extensionHours:REQUIRED');
    expect(problems({ parameters: { extensionHours: 48 } })).toContain('parameters.extensionHours:SCENARIO_MISMATCH');
    expect(problems({ actionType: 'REQUEST_VENDOR_CAPACITY_CONFIRMATION', scenario: null, scenarioResult: null, parameters: { vendorId: 'VN-999' } })).toContain('parameters.vendorId:UNKNOWN_VENDOR');
    expect(problems({ actionType: 'REQUEST_TARGETED_QUOTA_RECOVERY', scenario: null, scenarioResult: null, parameters: { quotaCellId: 'NOPE' } })).toContain('parameters.quotaCellId:UNKNOWN_QUOTA_CELL');
    expect(problems({ investigation: { investigationId: 'not-an-id', mode: 'MOCK', question: 'x' } })).toContain('investigation.investigationId:INVALID_FORMAT');
  });

  it('refuses a claimed simulation result that the deterministic engine does not give', () => {
    const claimed = { ...proposalInput().scenarioResult, status: 'FEASIBLE', conditions: [] };
    const result = h.read('previewRecoveryAction', JSON.stringify(proposalInput({ scenarioResult: claimed })));
    expect(result.data.valid).toBe(false);
    expect(result.data.errors[0]).toMatchObject({ field: 'scenarioResult', code: 'PROPOSAL_STALE' });
    expect(result.data.errors[0].details.current.status).toBe('FEASIBLE_IF_APPROVED');
  });

  it('refuses a proposal prepared against another revision or another store generation', () => {
    const stale = h.read('previewRecoveryAction', JSON.stringify(proposalInput({ sourceRevision: 7 })));
    expect(stale.data.errors[0]).toMatchObject({ field: 'sourceRevision', code: 'PROPOSAL_STALE' });
    const other = h.read('previewRecoveryAction', JSON.stringify(proposalInput({ sourceGeneration: 'gen_00000000-0000-0000-0000-000000000000' })));
    expect(other.data.errors[0]).toMatchObject({ field: 'sourceGeneration', code: 'PROPOSAL_STALE' });
  });
});

describe('recording an approved recovery action', () => {
  it('records the action with its audit event in one atomic save and changes no fieldwork figure', () => {
    const before = h.stored();
    const preview = previewed();
    const approval = approvalFor(preview);
    const saved = record(preview, approval);
    expect(saved.ok, JSON.stringify(saved.error)).toBe(true);
    expect(saved.data).toMatchObject({ saved: true, eventType: 'CHANGE', revision: 1, recordedBy: h.actor });
    const action = saved.data.action;
    expect(action).toMatchObject({
      actionId: 'RA-0001', projectId: 'QP-2602', actionType: 'REQUEST_DEADLINE_EXTENSION', status: 'OPEN', internalOnly: true,
      sourceRevision: 0, parameters: { extensionHours: 72 },
    });
    expect(action.approval).toMatchObject({ approvalId: approval.approvalId, approvedBy: h.actor, expectedRevision: 0, proposalSha256: preview.proposalSha256 });
    expect(action.scenarioResult.status).toBe('FEASIBLE_IF_APPROVED');
    expect(action.requiredExternalApprovals.every((d) => d.status === 'PENDING')).toBe(true);
    expect(action.history).toEqual([expect.objectContaining({ event: 'RECORDED', toStatus: 'OPEN', by: h.actor })]);

    const after = h.stored();
    expect(after.revision).toBe(1);
    expect(after.recoveryActions).toHaveLength(1);
    expect(after.storeGeneration).toBe(action.storeGeneration === preview.store.storeGeneration ? after.storeGeneration : action.storeGeneration);
    expect(after.auditEvents).toHaveLength(1);
    expect(after.auditEvents[0]).toMatchObject({ seq: 1, operation: 'recordRecoveryAction', eventType: 'CHANGE', actor: h.actor, projectIds: ['QP-2602'] });
    expect(after.auditEvents[0].summary).toMatchObject({ actionId: 'RA-0001', approvalId: approval.approvalId, internalOnly: true, fieldworkDataChanged: false });
    expect(saved.data.eventId).toBe(after.auditEvents[0].eventId);
    expect(after.usedGrants).toHaveLength(1);
    // Nothing in fieldwork changed: not the deadline, not a commitment, not a snapshot, not a quota.
    for (const name of ['projects', 'snapshots', 'quotaObservations', 'vendors', 'allocations', 'vendorObservations', 'commitments', 'softLaunchReviews', 'imports']) {
      expect(after[name], name).toEqual(before[name]);
    }
    expect(saved.data.impact).toHaveLength(1);
    expect(saved.data.impact[0].after).toEqual(saved.data.impact[0].before);
    // The grant and the approval never appear in what is stored or returned.
    expect(JSON.stringify(after)).not.toMatch(/\bv1\.[A-Za-z0-9_-]{40,}\./);
  });

  it('A. a stale expected revision saves nothing (checked under the writer lock)', () => {
    const preview = previewed();
    const approval = approvalFor(preview);
    // Another change lands after the approval was issued.
    expect(h.write('updateFieldworkStage', JSON.stringify({ projectId: 'QP-2607', fieldworkStage: 'FULL_LAUNCH', effectiveAt: '2026-12-03T08:00:00Z' })).ok).toBe(true);
    const generation = h.stored().storeGeneration;
    const fingerprint = h.fingerprint();
    // Even with the generation of the store as it is now, the revision no longer matches.
    const refused = record(preview, { ...approval, storeGeneration: generation });
    expect(refused.ok).toBe(false);
    expect(refused.error).toMatchObject({ code: 'STALE_APPROVAL', details: { expectedRevision: 0, currentRevision: 1 } });
    expect(h.fingerprint()).toBe(fingerprint);
    expect(h.stored().recoveryActions).toBeUndefined();
  });

  it('A. the revision is compared with the stored document at the moment of the save, not with an earlier read', () => {
    const preview = previewed();
    const approval = approvalFor(preview);
    const args = [preview.proposalJson, JSON.stringify(approval)];
    const grant = h.grant('recordRecoveryAction', args);
    // The store moves between the caller's own check and the call: a web-side check would have passed.
    const document = h.stored();
    const moved = JSON.parse(JSON.stringify(document));
    moved.storeGeneration = preview.store.storeGeneration.startsWith('gen_') ? preview.store.storeGeneration : undefined;
    expect(h.read('getServiceHealth').meta.revision).toBe(approval.expectedRevision);
    h.write('recordSoftLaunchReview', JSON.stringify({ projectId: 'QP-2607', decision: 'HOLD', reason: 'Waiting for more completes.' }));
    const refused = JSON.parse(FieldworkOperations.recordRecoveryAction(...args, grant));
    expect(refused.ok).toBe(false);
    expect(['STALE_APPROVAL', 'STORE_GENERATION_MISMATCH']).toContain(refused.error.code);
    expect(h.stored().recoveryActions).toBeUndefined();
    expect(h.stored().revision).toBe(1);
  });

  it('B. an approval that expires before execution is refused at execution time', () => {
    const preview = previewed();
    const now = Date.now();
    const fingerprint = h.fingerprint();
    // Valid when it was issued and when it was queued; expired by the time the save runs.
    const expired = record(preview, approvalFor(preview, { issuedAtMs: now - 600_000, expiresAtMs: now - 1 }));
    expect(expired.ok).toBe(false);
    expect(expired.error.code).toBe('APPROVAL_EXPIRED');
    expect(h.fingerprint()).toBe(fingerprint);
    // The same approval with time left is accepted: expiry was the only reason.
    expect(record(preview, approvalFor(preview, { issuedAtMs: now - 1000, expiresAtMs: now + 60_000 })).ok).toBe(true);
  });

  it('B. expiry is decided inside the save boundary, on the clock of that save', () => {
    const preview = previewed();
    const approval = approvalFor(preview, { issuedAtMs: 1_000_000, expiresAtMs: 1_000_000 + 60_000 });
    const ctx = (systemNowMs) => ({ referenceNowMs: Date.parse('2026-12-03T09:00:00Z'), systemNowMs, generation: preview.store.storeGeneration });
    const meta = { recordedAt: '2026-12-03T09:00:00.000Z', actor: h.actor, requestId: null };
    const attempt = (systemNowMs) => {
      try {
        return actionsModule.applyRecord(freshSeed(), JSON.parse(preview.proposalJson), approval, ctx(systemNowMs), meta).ok ? 'RECORDED' : 'INVALID';
      } catch (err) {
        return err.code;
      }
    };
    expect(attempt(1_000_000 + 59_999)).toBe('RECORDED');
    expect(attempt(1_000_000 + 60_000)).toBe('APPROVAL_EXPIRED');
    expect(attempt(1_000_000 + 3_600_000)).toBe('APPROVAL_EXPIRED');
  });

  it('B. expiry uses the real system clock, never the frozen fieldwork reference clock', () => {
    // The store's reference clock is the synthetic "now" of the fieldwork figures. It must not
    // decide whether a security approval is still alive, in either direction.
    const preview = previewed();
    const now = Date.now();
    const reference = (iso) => { process.env.QUOTAPILOT_TEST_NOW = iso; };
    try {
      // Reference clock years in the past: an approval that has really expired stays expired.
      reference('2020-01-01T00:00:00Z');
      expect(h.read('getServiceHealth').data.clock.referenceTime).toBe('2020-01-01T00:00:00Z');
      expect(record(preview, approvalFor(preview, { issuedAtMs: now - 600_000, expiresAtMs: now - 1 })).error.code).toBe('APPROVAL_EXPIRED');
      // Reference clock years in the future: an approval that is really still valid stays valid.
      reference('2035-01-01T00:00:00Z');
      expect(h.read('getServiceHealth').data.clock.referenceTime).toBe('2035-01-01T00:00:00Z');
      const meta = h.read('getServiceHealth').meta;
      const fresh = h.read('previewRecoveryAction', JSON.stringify({
        projectId: 'QP-2603', actionType: 'INVESTIGATE_LOW_INCIDENCE', description: 'Compare incidence by vendor.', parameters: {}, scenario: null, scenarioResult: null,
        evidence: [{ ref: 'E4.S1', tool: 'getSurveyPerformance', label: 'Incidence below expected', value: 'Recent incidence is below the expected incidence.', unit: null, observedAt: null }],
        investigation: { investigationId: 'inv_unit-test-0002', mode: 'MOCK', question: 'How is incidence performing against expectations?' },
        sourceRevision: meta.revision, sourceGeneration: meta.storeGeneration,
      }));
      expect(fresh.data.valid, JSON.stringify(fresh.data.errors)).toBe(true);
      const saved = record(fresh.data, approvalFor(fresh.data, { issuedAtMs: now - 1000, expiresAtMs: now + 60_000 }));
      expect(saved.ok, JSON.stringify(saved.error)).toBe(true);
      // The approval and audit times are real times too, not the reference time.
      expect(Math.abs(Date.parse(saved.data.action.approval.approvedAt) - now)).toBeLessThan(60_000);
      expect(Math.abs(Date.parse(h.stored().auditEvents[0].occurredAt) - now)).toBeLessThan(60_000);
    } finally {
      delete process.env.QUOTAPILOT_TEST_NOW;
    }
  });

  it('the action module cannot reach anything outside the store: no network, process or file system access', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const source = fs.readFileSync(path.join(here, '..', 'src', 'actions.js'), 'utf8');
    // Its only dependencies are the model, the recovery engine, the rules and the store's pure helpers.
    expect([...source.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]).sort()).toEqual(['./model', './recovery', './rules', './store']);
    expect(source).not.toMatch(/\bfetch\(|node:(http|https|net|tls|dgram|dns|child_process|fs)|XMLHttpRequest|WebSocket|process\.env/);
    // And the whole backend still has no dependency at all.
    expect(JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8')).dependencies).toBeUndefined();
  });

  it('C. an approval records one action: a repeat with a new grant is a replay, also after the process state is gone', () => {
    const preview = previewed();
    const approval = approvalFor(preview);
    expect(record(preview, approval).ok).toBe(true);
    const fingerprint = h.fingerprint();
    // A second, freshly signed grant for the same approval: the grant is new, the approval is not.
    const replay = record(preview, approval);
    expect(replay.ok).toBe(false);
    expect(replay.error).toMatchObject({ code: 'APPROVAL_REPLAYED', details: { actionId: 'RA-0001' } });
    // The protection is the stored record, not memory: a document read back from disk refuses it too.
    const reloaded = h.stored();
    expect(reloaded.recoveryActions.map((a) => a.approval.approvalId)).toEqual([approval.approvalId]);
    expect(h.fingerprint()).toBe(fingerprint);
    expect(h.stored().recoveryActions).toHaveLength(1);
  });

  it('C. the same grant cannot be used twice either', () => {
    const preview = previewed();
    const args = [preview.proposalJson, JSON.stringify(approvalFor(preview))];
    const grant = h.grant('recordRecoveryAction', args);
    expect(JSON.parse(FieldworkOperations.recordRecoveryAction(...args, grant)).ok).toBe(true);
    expect(JSON.parse(FieldworkOperations.recordRecoveryAction(...args, grant)).error.code).toBe('GRANT_REPLAYED');
    expect(h.stored().recoveryActions).toHaveLength(1);
  });

  it('C. a store that claims one approval for two actions is refused as invalid', () => {
    const preview = previewed();
    expect(record(preview, approvalFor(preview)).ok).toBe(true);
    const document = h.stored();
    document.recoveryActions.push({ ...document.recoveryActions[0], actionId: 'RA-0002' });
    h.overwrite(document);
    expect(h.read('getServiceHealth').error.code).toBe('DATA_INVALID');
  });

  it('D. an approval for another store generation is refused even when the revision matches', () => {
    const preview = previewed();
    const approval = approvalFor(preview);
    // The workspace is reset to the same seed: same data, same revision 0, a new store instance.
    const reset = freshSeed();
    reset.storeGeneration = storeModule.newGeneration();
    h.overwrite(reset);
    expect(h.read('getServiceHealth').meta.revision).toBe(approval.expectedRevision);
    const fingerprint = h.fingerprint();
    const refused = record(preview, approval);
    expect(refused.ok).toBe(false);
    expect(refused.error.code).toBe('STORE_GENERATION_MISMATCH');
    expect(h.fingerprint()).toBe(fingerprint);
  });

  it('D. a restored backup accepts nothing that was approved before, once its generation is rotated', () => {
    // Give the store a persisted generation, then approve at revision 1.
    h.write('updateFieldworkStage', JSON.stringify({ projectId: 'QP-2607', fieldworkStage: 'FULL_LAUNCH', effectiveAt: '2026-12-03T08:00:00Z' }));
    const backup = h.stored();
    const preview = previewed();
    const approval = approvalFor(preview);
    // A later change, then the backup is restored: same generation, same revision as approved.
    h.write('recordSoftLaunchReview', JSON.stringify({ projectId: 'QP-2607', decision: 'GO', reason: 'Recorded for the test.' }));
    h.overwrite(backup);
    expect(rotateModule.main(['--confirm'])).toBe(0);
    expect(h.stored().revision).toBe(approval.expectedRevision);
    const refused = record(preview, approval);
    expect(refused.error.code).toBe('STORE_GENERATION_MISMATCH');
    expect(h.stored().recoveryActions).toBeUndefined();
  });

  it('E. the approval is bound to the exact proposal: any difference is refused', () => {
    const preview = previewed();
    const approval = approvalFor(preview);
    const tampered = JSON.parse(preview.proposalJson);
    tampered.description = 'Tell the client the deadline has moved.';
    const args = [JSON.stringify(tampered), JSON.stringify(approval)];
    const refused = JSON.parse(FieldworkOperations.recordRecoveryAction(...args, h.grant('recordRecoveryAction', args)));
    expect(refused.error.code).toBe('APPROVAL_MISMATCH');
    for (const change of [
      (p) => { p.parameters.extensionHours = 96; p.scenario.actions.find((a) => a.type === 'EXTEND_DEADLINE').hours = 96; },
      (p) => { p.actionType = 'REQUEST_BUDGET_APPROVAL'; },
      (p) => { p.evidence[0].value = 999; },
      (p) => { p.projectId = 'QP-2603'; p.scenario = null; p.scenarioResult = null; p.actionType = 'ESCALATE_DELIVERY_RISK'; p.parameters = {}; },
    ]) {
      const changed = JSON.parse(preview.proposalJson);
      change(changed);
      const changedArgs = [JSON.stringify(changed), JSON.stringify(approval)];
      const result = JSON.parse(FieldworkOperations.recordRecoveryAction(...changedArgs, h.grant('recordRecoveryAction', changedArgs)));
      expect(result.ok).toBe(false);
      expect(['APPROVAL_MISMATCH', 'VALIDATION_FAILED']).toContain(result.error.code);
    }
    expect(h.stored().recoveryActions).toBeUndefined();
    expect(h.stored().revision).toBe(0);
  });

  it('E. the approval is bound to the operator: an approval issued to someone else is refused', () => {
    const preview = previewed();
    const refused = record(preview, approvalFor(preview, { operatorId: 'someone-else' }));
    expect(refused.error.code).toBe('APPROVAL_INVALID');
    expect(h.stored().revision).toBe(0);
  });

  it('E. a grant signed for one approval does not authorise another approval or another proposal', () => {
    const preview = previewed();
    const approval = approvalFor(preview);
    const args = [preview.proposalJson, JSON.stringify(approval)];
    const grant = h.grant('recordRecoveryAction', args);
    const otherApproval = JSON.stringify({ ...approval, expiresAtMs: approval.expiresAtMs + 1 });
    expect(JSON.parse(FieldworkOperations.recordRecoveryAction(preview.proposalJson, otherApproval, grant)).error.code).toBe('GRANT_MISMATCH');
    expect(JSON.parse(FieldworkOperations.recordRecoveryAction(`${preview.proposalJson} `, JSON.stringify(approval), grant)).error.code).toBe('GRANT_MISMATCH');
    expect(JSON.parse(FieldworkOperations.recordRecoveryAction(...args, h.grant('updateRecoveryActionStatus', args))).error.code).toBe('GRANT_MISMATCH');
    expect(h.stored().revision).toBe(0);
  });

  it('refuses malformed, over-long-lived, future-dated and extended approvals', () => {
    const preview = previewed();
    const now = Date.now();
    const code = (approval) => record(preview, approval).error?.code;
    expect(code({ ...approvalFor(preview), note: 'approved by the client' })).toBe('APPROVAL_INVALID');
    expect(code(approvalFor(preview, { approvalId: 'short' }))).toBe('APPROVAL_INVALID');
    expect(code(approvalFor(preview, { expiresAtMs: now + 16 * 60_000 }))).toBe('APPROVAL_INVALID');
    expect(code(approvalFor(preview, { issuedAtMs: now + 5 * 60_000, expiresAtMs: now + 10 * 60_000 }))).toBe('APPROVAL_INVALID');
    expect(code(approvalFor(preview, { proposalSha256: 'not-a-hash' }))).toBe('APPROVAL_INVALID');
    expect(code(approvalFor(preview, { expectedRevision: '0' }))).toBe('APPROVAL_INVALID');
    expect(h.stored().revision).toBe(0);
  });

  it('is denied without a grant, with an invented grant, and on a read-only instance', () => {
    const preview = previewed();
    const approval = JSON.stringify(approvalFor(preview));
    expect(JSON.parse(FieldworkOperations.recordRecoveryAction(preview.proposalJson, approval, '')).error.code).toBe('GRANT_REQUIRED');
    expect(JSON.parse(FieldworkOperations.recordRecoveryAction(preview.proposalJson, approval, 'v1.e30.AAAA')).error.code).toBe('GRANT_INVALID');
    process.env.QUOTAPILOT_WRITES = 'disabled';
    const args = [preview.proposalJson, approval];
    expect(JSON.parse(FieldworkOperations.recordRecoveryAction(...args, h.grant('recordRecoveryAction', args))).error.code).toBe('WRITES_DISABLED');
    expect(JSON.parse(FieldworkOperations.updateRecoveryActionStatus('{}', 'x')).error.code).toBe('WRITES_DISABLED');
    expect(h.stored().revision).toBe(0);
  });

  it('a proposal that relies on no simulation records without a scenario result', () => {
    const preview = previewed({
      projectId: 'QP-2606', actionType: 'REQUEST_UPDATED_OBSERVATIONS', description: 'Ask for a current fieldwork observation before assessing recovery.',
      parameters: {}, scenario: null, scenarioResult: null,
    });
    const saved = record(preview, approvalFor(preview));
    expect(saved.ok, JSON.stringify(saved.error)).toBe(true);
    expect(saved.data.action).toMatchObject({ projectId: 'QP-2606', scenario: null, scenarioResult: null, outstandingConditions: [] });
    expect(saved.data.action.requiredExternalApprovals).toEqual([expect.objectContaining({ kind: 'SOURCE', code: 'UPDATED_OBSERVATIONS', status: 'PENDING' })]);
  });
});

describe('internal lifecycle and tracking', () => {
  function recorded() {
    const preview = previewed();
    const saved = record(preview, approvalFor(preview));
    expect(saved.ok, JSON.stringify(saved.error)).toBe(true);
    return saved.data.action;
  }
  const update = (payload) => h.write('updateRecoveryActionStatus', JSON.stringify(payload));

  it('moves OPEN to IN_PROGRESS to COMPLETED with an attributed history and an audit event each', () => {
    recorded();
    const started = update({ actionId: 'RA-0001', status: 'IN_PROGRESS', expectedStatus: 'OPEN', note: 'Email drafted for the account lead.' });
    expect(started.ok, JSON.stringify(started.error)).toBe(true);
    expect(started.data.action.status).toBe('IN_PROGRESS');
    const done = update({ actionId: 'RA-0001', status: 'COMPLETED', expectedStatus: 'IN_PROGRESS' });
    expect(done.data.action.history.map((x) => `${x.event}:${x.fromStatus}>${x.toStatus}:${x.by}`)).toEqual([
      'RECORDED:null>OPEN:operator-1', 'STATUS_CHANGED:OPEN>IN_PROGRESS:operator-1', 'STATUS_CHANGED:IN_PROGRESS>COMPLETED:operator-1',
    ]);
    const stored = h.stored();
    expect(stored.revision).toBe(3);
    expect(stored.auditEvents.map((e) => e.operation)).toEqual(['recordRecoveryAction', 'updateRecoveryActionStatus', 'updateRecoveryActionStatus']);
    expect(stored.auditEvents[2].summary).toMatchObject({ actionId: 'RA-0001', fromStatus: 'IN_PROGRESS', status: 'COMPLETED', fieldworkDataChanged: false });
  });

  it('completing the internal task changes no deadline, commitment or quota', () => {
    const before = h.stored();
    recorded();
    update({ actionId: 'RA-0001', status: 'COMPLETED', expectedStatus: 'OPEN' });
    const after = h.stored();
    expect(after.projects.find((p) => p.projectId === 'QP-2602').deadlineAt).toBe(before.projects.find((p) => p.projectId === 'QP-2602').deadlineAt);
    expect(after.commitments).toEqual(before.commitments);
    expect(after.projects).toEqual(before.projects);
    // The client's approval is still pending: completing the task is not receiving the approval.
    expect(after.recoveryActions[0].requiredExternalApprovals.every((d) => d.status === 'PENDING')).toBe(true);
    expect(h.read('getRecoveryOptions', 'QP-2602').data.candidates.find((c) => c.candidateId === 'DEADLINE_EXTENSION').result.outcome.status).toBe('FEASIBLE_IF_APPROVED');
  });

  it('refuses invalid transitions, a stale expected status, a cancellation without a note and unknown fields', () => {
    recorded();
    const code = (payload) => update(payload).error?.details?.errors?.[0]?.code;
    expect(code({ actionId: 'RA-0009', status: 'IN_PROGRESS', expectedStatus: 'OPEN' })).toBe('UNKNOWN_ACTION');
    expect(code({ actionId: 'RA-0001', status: 'IN_PROGRESS', expectedStatus: 'IN_PROGRESS' })).toBe('ACTION_STATUS_CONFLICT');
    expect(code({ actionId: 'RA-0001', status: 'OPEN', expectedStatus: 'OPEN' })).toBe('INVALID_TRANSITION');
    expect(code({ actionId: 'RA-0001', status: 'CANCELLED', expectedStatus: 'OPEN' })).toBe('REQUIRED');
    expect(code({ actionId: 'RA-0001', status: 'IN_PROGRESS', expectedStatus: 'OPEN', deadlineAt: '2026-12-08T17:00:00Z' })).toBe('UNKNOWN_FIELD');
    expect(h.stored().revision).toBe(1);
    expect(update({ actionId: 'RA-0001', status: 'CANCELLED', expectedStatus: 'OPEN', note: 'Client declined by phone.' }).ok).toBe(true);
    expect(code({ actionId: 'RA-0001', status: 'IN_PROGRESS', expectedStatus: 'CANCELLED' })).toBe('INVALID_TRANSITION');
  });

  it('lists actions newest first with filters, counts and pending external decisions', () => {
    recorded();
    const second = previewed({
      projectId: 'QP-2606', actionType: 'REQUEST_UPDATED_OBSERVATIONS', description: 'Ask for a current observation.', parameters: {}, scenario: null, scenarioResult: null,
    });
    expect(record(second, approvalFor(second)).ok).toBe(true);
    update({ actionId: 'RA-0001', status: 'IN_PROGRESS', expectedStatus: 'OPEN' });

    const all = h.read('listRecoveryActions', '{}').data;
    expect(all.actions.map((a) => a.actionId)).toEqual(['RA-0002', 'RA-0001']);
    expect(all.countsByStatus).toEqual({ OPEN: 1, IN_PROGRESS: 1, COMPLETED: 0, CANCELLED: 0 });
    expect(all.externalDecisionsPending).toBeGreaterThanOrEqual(3);
    expect(all.actions[1]).toMatchObject({ projectName: 'EV Purchase Intent Study', internalOnly: true, approvedBy: 'operator-1', scenarioStatus: 'FEASIBLE_IF_APPROVED', allowedTransitions: ['COMPLETED', 'CANCELLED'] });

    expect(h.read('listRecoveryActions', JSON.stringify({ projectId: 'QP-2602' })).data.actions.map((a) => a.actionId)).toEqual(['RA-0001']);
    expect(h.read('listRecoveryActions', JSON.stringify({ status: 'OPEN' })).data.actions.map((a) => a.actionId)).toEqual(['RA-0002']);
    expect(h.read('listRecoveryActions', JSON.stringify({ projectId: 'ALL', status: 'ALL' })).data.total).toBe(2);
    expect(h.read('listRecoveryActions', JSON.stringify({ status: 'SENT' })).error.code).toBe('INVALID_FILTERS');
    expect(h.read('listRecoveryActions', JSON.stringify({ owner: 'me' })).error.code).toBe('INVALID_FILTERS');
    expect(h.read('listRecoveryActions', '{}').data.actionTypes).toHaveLength(11);
  });

  it('returns one action with its history and the audit events that recorded it', () => {
    recorded();
    update({ actionId: 'RA-0001', status: 'IN_PROGRESS', expectedStatus: 'OPEN' });
    const detail = h.read('getRecoveryAction', 'ra-0001').data;
    expect(detail.action.actionId).toBe('RA-0001');
    expect(detail.auditEvents.map((e) => e.operation)).toEqual(['recordRecoveryAction', 'updateRecoveryActionStatus']);
    expect(detail.project).toMatchObject({ projectId: 'QP-2602', deadlineAt: '2026-12-05T17:00:00Z' });
    expect(h.read('getRecoveryAction', 'RA-0404').error.code).toBe('NOT_FOUND');
    expect(h.read('getRecoveryAction', 'nonsense').error.code).toBe('INVALID_INPUT');
  });

  it('a store without recorded actions answers an empty list and reads never write', () => {
    const before = h.fingerprint();
    const list = h.read('listRecoveryActions', '{}').data;
    expect(list).toMatchObject({ total: 0, totalRecorded: 0, actions: [] });
    expect(h.fingerprint()).toBe(before);
  });

  it('the audit trail stays an unbroken chain after actions are recorded and updated', () => {
    recorded();
    update({ actionId: 'RA-0001', status: 'IN_PROGRESS', expectedStatus: 'OPEN' });
    expect(storeModule.auditChainProblems(h.stored().auditEvents)).toEqual([]);
    const trail = h.read('getAuditTrail', 'QP-2602').data;
    expect(trail.events.map((e) => e.operation)).toEqual(['updateRecoveryActionStatus', 'recordRecoveryAction']);
    // An edit to a recorded action outside the application leaves the trail intact but is still
    // caught where it breaks a rule of the document (here: the internalOnly flag).
    const document = h.stored();
    document.recoveryActions[0].internalOnly = false;
    h.overwrite(document);
    expect(h.read('getServiceHealth').error.code).toBe('DATA_INVALID');
  });
});
