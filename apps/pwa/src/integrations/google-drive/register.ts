// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Google Drive in the app. `createApp` builds the Drive session and its asset source; `register` adds the rest: the
 * Drive items of the File menu, the launch, settings backup and conflict dialogs, the My Drive section of Storage and
 * sync, opening from Drive on Home and the Data page, the launch the routes open with, and the save state while Drive
 * is connected. Without a Drive service the dialogs and Storage and sync say that Drive is disabled.
 */
import type { IntegrationHost } from '../../app/integrations.svelte.js';
import DriveDialogs from './DriveDialogs.svelte';
import DriveFileMenu from './DriveFileMenu.svelte';
import DriveStorage from './DriveStorage.svelte';
import { takeDriveLaunch } from './launch.js';

/** `takeLaunch` reads the launch from the page's URL once; tests give their own. */
export function register(app: IntegrationHost, takeLaunch = takeDriveLaunch) {
  const { drive } = app.studio;
  app.setLaunch({ drive, launch: takeLaunch() });
  app.addPart('file-menu', DriveFileMenu, { app });
  app.addPart('dialogs', DriveDialogs, { app });
  app.addPart('storage', DriveStorage, { app });
  if (!drive) return;
  app.extend('home', {
    get onOpenDrive() {
      return drive.connected
        ? async () => {
            if (await drive.open()) app.routes.leaveHome();
          }
        : undefined;
    },
  });
  app.extend('data', { openDrive: drive.openData, pickTemplate: drive.pickTemplate });
  app.describeSaveState((saveState) => drive.saveState || (drive.connected ? 'Local · ' + saveState : saveState));
}
