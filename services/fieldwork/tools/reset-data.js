'use strict';
/**
 * Restores a data store to the deterministic synthetic seed. Fails closed.
 *
 *   QUOTAPILOT_MODE=test QUOTAPILOT_DATA_FILE=<file> node tools/reset-data.js
 *       Resets an isolated TEST store. The store's folder must contain the marker file
 *       ".quotapilot-test-store"; anything else is refused. This is the only form that
 *       automated tests use.
 *
 *   node tools/reset-data.js --demo --confirm [--reference-time=2026-12-05T05:00:00Z]
 *       Restores the DEMO workspace (data/fieldwork.json) to the demo seed: the synthetic story
 *       as of the demo reference time (default DEMO_REFERENCE_TIME in tools/build-seed.js; every
 *       synthetic timestamp moves with it). A deliberate operator action: it needs both flags,
 *       and the current file is first copied to a timestamped backup beside it. Without
 *       --confirm it only reports what it would do.
 *       A test store is always reset to the fixture seed; --reference-time is refused for it.
 *
 * The operational store is never reset by this tool.
 */
const fs = require('node:fs');
const path = require('node:path');
const { buildSeed, buildDemoSeed, DEMO_REFERENCE_TIME } = require('./build-seed');
const store = require('../src/store');

function main(argv) {
  const flags = new Set(argv);
  let location;
  try {
    location = store.resolveStore();
  } catch (err) {
    console.error(`Reset refused: ${err.message}`);
    return 1;
  }
  const referenceArg = argv.find((arg) => arg.startsWith('--reference-time='));
  const referenceTime = referenceArg ? referenceArg.slice('--reference-time='.length) : null;
  if (referenceTime !== null && location.kind !== 'DEMO_WORKSPACE') {
    console.error('Reset refused: --reference-time applies only to the demo workspace. Test stores always use the fixture seed.');
    return 1;
  }
  let dataset;
  try {
    dataset = location.kind === 'DEMO_WORKSPACE' ? buildDemoSeed(referenceTime ?? DEMO_REFERENCE_TIME) : buildSeed();
  } catch (err) {
    console.error(`Reset refused: ${err.message}`);
    return 1;
  }
  // A reset creates a new store instance: approvals given for the replaced one are refused afterwards.
  dataset.storeGeneration = store.newGeneration();
  const summary = `${dataset.projects.length} projects, ${dataset.snapshots.length} snapshots`;

  if (location.kind === 'TEST_STORE') {
    // A run can label its store, so a test can prove which store answered a call.
    const runId = (process.env.QUOTAPILOT_TEST_RUN_ID || '').trim();
    if (runId) {
      if (!/^[A-Za-z0-9-]{1,60}$/.test(runId)) {
        console.error('Reset refused: QUOTAPILOT_TEST_RUN_ID must be 1-60 letters, digits or dashes.');
        return 1;
      }
      dataset.datasetId = `quotapilot-test-${runId}`;
    }
    try {
      store.resetTestStore(dataset);
    } catch (err) {
      console.error(err.message);
      return 1;
    }
    console.log(`Reset the isolated test store: ${summary}.`);
    return 0;
  }

  if (location.kind === 'OPERATIONAL_STORE') {
    console.error('Reset refused: the operational store is never reset by this tool.');
    return 1;
  }

  // Demo workspace.
  if (!flags.has('--demo')) {
    console.error('Reset refused: this is not a marked test store. To restore the demo workspace deliberately, run "npm run demo:reset -- --confirm".');
    return 1;
  }
  const exists = fs.existsSync(location.file);
  if (!flags.has('--confirm')) {
    console.log(exists
      ? `This would replace the demo workspace with the synthetic seed as of ${dataset.referenceTime} (the current file is backed up first). Re-run with --confirm to do it.`
      : 'The demo workspace has no saved changes; it already serves the demo seed. Nothing to reset.');
    return exists ? 2 : 0;
  }
  fs.mkdirSync(location.dir, { recursive: true });
  if (exists) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = path.join(location.dir, `fieldwork.backup-${stamp}.json`);
    fs.copyFileSync(location.file, backup);
    console.log(`Backed up the current demo workspace to ${path.basename(backup)}.`);
  }
  store.writeAtomically(location.file, dataset);
  console.log(`Restored the demo workspace to the synthetic seed: ${summary}, demo reference time ${dataset.referenceTime}.`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { main };
