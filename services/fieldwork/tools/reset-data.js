'use strict';
/**
 * Resets the runtime demo data store to the deterministic synthetic seed.
 *
 *   node tools/reset-data.js
 *
 * Writes only services/fieldwork/data/fieldwork.json (or the file named by
 * QUOTAPILOT_DATA_FILE). A running Gateway picks the reset up on its next call,
 * because the service reads the store on every request.
 */
const fs = require('node:fs');
const path = require('node:path');
const { buildSeed } = require('./build-seed');
const { storeFile } = require('../src/dataset');

const target = storeFile();
fs.mkdirSync(path.dirname(target), { recursive: true });
const dataset = buildSeed();
fs.writeFileSync(target, `${JSON.stringify(dataset, null, 2)}\n`);
console.log(`Reset demo data: ${dataset.projects.length} projects, ${dataset.snapshots.length} snapshots -> ${target}`);
