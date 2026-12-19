// SPDX-License-Identifier: AGPL-3.0-or-later
export type DriveLaunch = { id: string; resourceKey?: string; userId?: string };

// Drive supplies an encoded JSON object. URLSearchParams decodes it once.
// Consume the request once, before loading Google scripts or restoring a draft.
export function takeDriveLaunch(): DriveLaunch | 'invalid' | undefined {
  const url = new URL(location.href);
  if (!url.pathname.endsWith('/drive-open')) return;
  const states = url.searchParams.getAll('state');
  history.replaceState(null, '', new URL('.', url).pathname);
  if (states.length !== 1 || states[0].length > 8192) return 'invalid';
  try {
    const state = JSON.parse(states[0]);
    if (state?.action !== 'open' || !Array.isArray(state.ids) || state.ids.length !== 1) return 'invalid';
    const [id] = state.ids;
    if (typeof id !== 'string' || !/^[\w-]{1,256}$/.test(id) || id === 'root') return 'invalid';
    const { resourceKeys, userId } = state;
    if (userId !== undefined && (typeof userId !== 'string' || !/^\d{1,64}$/.test(userId))) return 'invalid';
    if (resourceKeys != null && (typeof resourceKeys !== 'object' || Array.isArray(resourceKeys))) return 'invalid';
    const key = resourceKeys && Object.hasOwn(resourceKeys, id) ? resourceKeys[id] : undefined;
    if (key != null && (typeof key !== 'string' || !/^[\w-]{0,512}$/.test(key))) return 'invalid';
    return { id, userId, resourceKey: key || undefined };
  } catch {
    return 'invalid';
  }
}
