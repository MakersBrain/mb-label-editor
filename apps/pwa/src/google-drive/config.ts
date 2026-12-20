// SPDX-License-Identifier: AGPL-3.0-or-later
export type DriveConfig = { clientId: string; key: string; appId: string };

/** No values disable Drive. Invalid builds fail before bundling, invalid clients stay local. */
export function driveConfig(env: Record<string, string | undefined>): DriveConfig | null | undefined {
  const {
    VITE_GOOGLE_CLIENT_ID: clientId,
    VITE_GOOGLE_PICKER_API_KEY: key,
    VITE_GOOGLE_CLOUD_PROJECT_NUMBER: appId,
  } = env;
  if (!clientId && !key && !appId) return undefined;
  if (
    !clientId ||
    !key ||
    !appId ||
    !/^[1-9]\d*$/.test(appId) ||
    !clientId.startsWith(appId + '-') ||
    !/^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId) ||
    !/^AIza[\w-]{35}$/.test(key)
  )
    return null;
  return { clientId, key, appId };
}

/** One signed image, separate public OAuth configurations on the two Studio hosts. */
export function runtimeDriveConfig(content: string, origin: string) {
  const fields = content.split(' ');
  if (fields.length !== 4 || fields[0] !== origin) return undefined;
  return driveConfig({
    VITE_GOOGLE_CLIENT_ID: fields[1],
    VITE_GOOGLE_PICKER_API_KEY: fields[2],
    VITE_GOOGLE_CLOUD_PROJECT_NUMBER: fields[3],
  });
}
