// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudioServices } from '../src/index.js';

/**
 * Unit tests run without a DOM, so they cannot mount a component to initialise. This stands in for Svelte's
 * component tree: `component` initialises a component nested in the one initialising, and each component sees the
 * context its ancestors set, as Svelte's own `getContext` does.
 */
const tree = vi.hoisted(() => {
  const stack: Map<unknown, unknown>[] = [];
  const current = (name: string) => {
    const top = stack.at(-1);
    if (!top) throw new Error(`${name} can only be used during component initialisation`);
    return top;
  };
  return {
    component<T>(init: () => T): T {
      stack.push(new Map(stack.at(-1)));
      try {
        return init();
      } finally {
        stack.pop();
      }
    },
    getContext: (key: unknown) => current('getContext').get(key),
    setContext: (key: unknown, value: unknown) => (current('setContext').set(key, value), value),
    reset: () => (stack.length = 0),
  };
});

vi.mock('svelte', async (original) => ({
  ...(await original<typeof import('svelte')>()),
  getContext: tree.getContext,
  setContext: tree.setContext,
}));

const { getStudioServices, setStudioServices } = await import('../src/ui/services-context.js');
const { component } = tree;

beforeEach(() => tree.reset());

describe('studio services context', () => {
  it('gives the services to the component that sets them and to its descendants', () => {
    const services: StudioServices = { printing: { printerId: 'a' } };
    const seen = component(() => {
      expect(setStudioServices(services)).toBe(services);
      return { own: getStudioServices(), descendant: component(() => component(() => getStudioServices())) };
    });
    expect(seen.own).toBe(services);
    expect(seen.descendant).toBe(services);
  });

  it('gives nothing to a component without an ancestor that set services', () => {
    expect(component(() => getStudioServices())).toBeUndefined();
    component(() => setStudioServices({}));
    expect(component(() => getStudioServices())).toBeUndefined();
  });

  it('lets a nearer component give other services', () => {
    const outer: StudioServices = { host: { persistData: true } };
    const inner: StudioServices = { host: { persistData: false } };
    const seen = component(() => {
      setStudioServices(outer);
      return component(() => {
        setStudioServices(inner);
        return component(() => getStudioServices());
      });
    });
    expect(seen).toBe(inner);
  });

  it('keeps the services under a key of its own', () => {
    component(() => {
      setStudioServices({});
      expect(tree.getContext('studio-services')).toBeUndefined();
    });
  });
});
