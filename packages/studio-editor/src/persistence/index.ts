// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The persistence layer: the IndexedDB database and the autosaver. `StoredPreferences` stays empty until the
 * root entry, which declares the editor preferences, is part of the program.
 */
export * from './database.js';
