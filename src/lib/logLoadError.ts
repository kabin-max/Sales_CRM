/**
 * Error handler for background loads (drawer details, pickers, palette data).
 * The section stays in its empty state, but the failure is logged instead of
 * surfacing as an unhandled promise rejection.
 */
export function logLoadError(what: string) {
  return (err: unknown): void => {
    console.error(`[load] Failed to load ${what}:`, err);
  };
}
