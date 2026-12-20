// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The editor preferences that the app keeps in the browser. They name settings of the output and engine layers, so
 * they are declared here, above persistence, which stores them as one value and learns their type from the
 * `StoredPreferences` augmentation below. Keep the shape compatible with what browsers already hold.
 */
import type { ContinuousPrintOptions } from './engine/sdk-types.js';
import type { SheetPreferencesV1 } from './output/sheets/types.js';

export interface EditorPreferences {
  gridSize: number;
  showGrid: boolean;
  showRulers: boolean;
  snapping: boolean;
  defaultPrinterId?: string;
  defaultRoute?: string;
  theme: 'system' | 'light' | 'dark';
  sheet?: SheetPreferencesV1;
  continuousPrint?: Record<string, ContinuousPrintOptions>;
}

declare module './persistence/database.js' {
  interface StoredPreferences {
    editor: EditorPreferences;
  }
}
