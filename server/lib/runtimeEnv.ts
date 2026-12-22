/**
 * Runtime environment. Read at call time (not cached) so tests and restarts see the current
 * environment.
 */
export function isProductionEnv(): boolean {
  return process.env.NODE_ENV === 'production';
}
