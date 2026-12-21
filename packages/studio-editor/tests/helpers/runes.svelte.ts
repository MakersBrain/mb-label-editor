// SPDX-License-Identifier: AGPL-3.0-or-later
/** Mount a controller's effects without requiring component markup or a DOM. */
export function effectScope<T>(create: () => T) {
  let value!: T;
  const dispose = $effect.root(() => {
    value = create();
  });
  return { value, dispose };
}

export function reactiveValue<T extends object>(value: T): T {
  const state = $state(value);
  return state;
}

/** A value followed the way a component follows it: in a `$derived`, which only recomputes for reactive reads. */
export function derivedValue<T>(read: () => T) {
  const value = $derived(read());
  return {
    get current() {
      return value;
    },
  };
}
