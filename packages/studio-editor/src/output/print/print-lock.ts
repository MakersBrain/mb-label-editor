// SPDX-License-Identifier: AGPL-3.0-or-later
export const printLock = 'makersbrain.device-output.v1';

export async function sharedOutput<T>(operation: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return operation();
  return await locks.request(printLock, { mode: 'shared', ifAvailable: true }, async (lock) => {
    if (!lock) throw new Error('An inventory print run is active. Try again when it finishes.');
    return operation();
  });
}
