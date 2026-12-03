'use strict';
// A separate writer PROCESS for the concurrency test. It registers a series of synthetic
// projects on the store named by the environment (always a throw-away test store in the OS
// temp folder, set up by the test harness) and prints one JSON line with what happened.
//
//   node concurrent-writer.js <throw-away signing key file> <writer number> <how many>
//
// Not a test file and never used outside the unit tests.
const crypto = require('node:crypto');
const fs = require('node:fs');
const { FieldworkOperations } = require('../../index.js');
const auth = require('../../src/auth.js');

const [keyFile, writer, count] = process.argv.slice(2);
const privateKey = crypto.createPrivateKey(fs.readFileSync(keyFile, 'utf8'));
const outcomes = [];

for (let i = 0; i < Number(count); i++) {
  const projectId = `QP-3${writer}${String(i).padStart(2, '0')}`;
  const args = [JSON.stringify({
    projectId, projectName: `Concurrent writer ${writer}, project ${i}`, clientName: 'Synthetic client', market: 'Canada', marketCode: 'CA',
    fieldworkStage: 'FULL_LAUNCH', targetSample: 300, expectedIncidencePct: 30, expectedLoiMinutes: 10, currency: 'CAD',
    startAt: '2026-11-30T12:00:00Z', fullLaunchAt: '2026-11-30T12:00:00Z', deadlineAt: '2026-12-12T22:00:00Z', timezone: 'America/Toronto',
  })];
  const grant = auth.createGrant({ privateKey, operation: 'registerProject', args, actor: `writer-${writer}` });
  const envelope = JSON.parse(FieldworkOperations.registerProject(...args, grant));
  outcomes.push(envelope.ok
    ? { projectId, ok: true, revision: envelope.data.revision, eventId: envelope.data.eventId }
    : { projectId, ok: false, code: envelope.error.code });
}
process.stdout.write(`${JSON.stringify(outcomes)}\n`);
