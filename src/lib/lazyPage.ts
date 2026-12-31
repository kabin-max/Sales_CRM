import React from 'react';
import { matchRoutes, type RouteObject } from 'react-router-dom';

type Loader = () => Promise<unknown>;

const loaders = new Map<unknown, Loader>();
let routes: RouteObject[] = [];

/**
 * Route-level code splitting: `lazyPage(() => import('./pages/X'), 'X')`
 * gives a component whose module loads on first render, in its own chunk.
 * Works for named exports (pass the name) and default exports (omit it).
 */
export function lazyPage<M extends Record<string, unknown>>(
  load: () => Promise<M>,
  exportName: keyof M = 'default',
): React.LazyExoticComponent<React.ComponentType<any>> {
  const page = React.lazy(async () => {
    const mod = await load();
    return { default: mod[exportName] as React.ComponentType<any> };
  });
  loaders.set(page, load);
  return page;
}

/** Load every registered page module (used by tests). */
export function preloadAllPages(): Promise<unknown[]> {
  return Promise.all([...loaders.values()].map((load) => load()));
}

/** The app's routes, so `preloadPage` can tell which page an address opens. */
export function setPreloadRoutes(appRoutes: RouteObject[]): void {
  routes = appRoutes;
}

function loadersIn(node: React.ReactNode, found: Set<Loader>): Set<Loader> {
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement<{ children?: React.ReactNode }>(child)) return;
    const load = loaders.get(child.type);
    if (load) found.add(load);
    loadersIn(child.props.children, found);
  });
  return found;
}

/**
 * Download the code of the page at `href` before it is opened. Only code: the
 * page still checks permissions and loads its records when it is opened.
 */
export async function preloadPage(href: string): Promise<void> {
  const found = new Set<Loader>();
  for (const { route } of matchRoutes(routes, href) ?? []) loadersIn(route.element, found);
  // A failed download is not a problem here: opening the page tries again.
  await Promise.all([...found].map((load) => load().catch(() => undefined)));
}
