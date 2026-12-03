'use strict';
/**
 * Compatibility entry point for the dataset (kept so Phase 0 imports keep working).
 *
 * Persistence lives in ./store (runtime modes, atomic writes, audit chain) and the schema
 * and its validation live in ./model. Import those directly in new code.
 */
const { ServiceError, loadDataset, storeFile, SEED_FILE, validateStoreDocument } = require('./store');
const { validateDataset } = require('./model');

module.exports = { ServiceError, loadDataset, validateDataset, validateStoreDocument, storeFile, SEED_FILE };
