'use strict';
/**
 * Gives the data store of the current runtime mode a new store generation.
 *
 * This is the last step of the supported restore procedure (docs/DATA_MODEL.md, "Recovery"):
 *
 *   1. npm run gateway:stop
 *   2. copy the backup over the store file
 *   3. npm run store:rotate-generation -- --confirm
 *   4. npm run gateway:start
 *
 * A restored file carries the generation and revision it had when it was saved. Without step
 * 3, an approval that was outstanding for that generation and revision would be accepted again
 * until it expires. After step 3 every such approval is refused (STORE_GENERATION_MISMATCH).
 *
 * The tool changes nothing but the generation: data, revision and audit trail stay as they are.
 * Without --confirm it only reports what it would do. In test mode it works on a marked test
 * store only.
 */
const store = require('../src/store');

function main(argv) {
  const flags = new Set(argv);
  let location;
  try {
    location = store.resolveStore();
  } catch (err) {
    console.error(`Refused: ${err.message}`);
    return 1;
  }
  if (!flags.has('--confirm')) {
    console.log(`This would give the ${location.kind} a new store generation. Outstanding approvals for the current one would be refused afterwards. Data, revision and audit trail are not changed. Re-run with --confirm to do it.`);
    return 2;
  }
  try {
    const result = store.rotateGeneration();
    // Generations are identifiers, not secrets; only their first characters are shown.
    console.log(`New store generation assigned (${result.generation.slice(0, 12)}...), revision ${result.revision} unchanged. Restart the Gateway if it is running.`);
    return 0;
  } catch (err) {
    console.error(`Refused: ${err.message}`);
    return 1;
  }
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { main };
