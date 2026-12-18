import React from 'react';

type Loader = () => Promise<unknown>;

const loaders: Loader[] = [];

/**
 * Route-level code splitting: `lazyPage(() => import('./pages/X'), 'X')`
 * gives a component whose module loads on first render, in its own chunk.
 * Works for named exports (pass the name) and default exports (omit it).
 */
export function lazyPage<M extends Record<string, unknown>>(
  load: () => Promise<M>,
  exportName: keyof M = 'default',
): React.LazyExoticComponent<React.ComponentType<any>> {
  loaders.push(load);
  return React.lazy(async () => {
    const mod = await load();
    return { default: mod[exportName] as React.ComponentType<any> };
  });
}

/** Load every registered page module (used by tests; could be used to warm the cache). */
export function preloadAllPages(): Promise<unknown[]> {
  return Promise.all(loaders.map((load) => load()));
}
