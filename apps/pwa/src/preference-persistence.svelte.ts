// SPDX-License-Identifier: AGPL-3.0-or-later
import { untrack } from 'svelte';
import type { EditorDatabase, EditorPreferences } from '@makersbrain/studio-editor';
import { debounced } from './persistence-timer.js';

export function createPreferencePersistence(options: {
  database: Pick<EditorDatabase, 'getPreferences' | 'savePreferences'>;
  read(): EditorPreferences;
  apply(preferences: EditorPreferences): void;
  ready(): boolean;
  view(): unknown[];
  status(message: string): void;
}) {
  let lastView = '';
  const report = (label: string) => (error: unknown) =>
    options.status(`${label}: ${error instanceof Error ? error.message : String(error)}`);
  const save = () => options.database.savePreferences(options.read()).catch(report('Preferences not saved'));
  const saver = debounced(1000, save);
  $effect(() => {
    if (!options.ready()) return;
    const view = JSON.stringify(options.view());
    if (view !== lastView) {
      const initial = !lastView;
      lastView = view;
      if (!initial) untrack(saver);
    }
  });
  return {
    save,
    async restore() {
      try {
        const preferences = await options.database.getPreferences<EditorPreferences>();
        if (preferences) options.apply(preferences);
      } catch (error) {
        report('Preferences unavailable')(error);
      }
    },
    dispose: () => saver.cancel(),
  };
}
