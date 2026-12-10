/**
 * The brain's wall clock is the owner's (owner, 10 Dec 2026, R3-1).
 *
 * A hosted brain runs on a UTC machine while its schedules fire in
 * config.timezone. Every local-time reading in the process (the notch's
 * evening line, its day boundary, an agent's weeks, Today, "tomorrow")
 * uses the process zone, so the daemon sets process.env.TZ to
 * config.timezone at start, before the notch is made, and again on a
 * config reload when the zone changes. Bun honours a runtime TZ change.
 */

/** Whether `zone` is a usable IANA time zone name. */
export function isValidTimezone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !zone.trim() || zone !== zone.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Set the process zone to `zone`. An invalid zone leaves TZ alone and is
 * logged; an absent one does nothing. Returns whether TZ now holds `zone`.
 */
export function applyProcessTimezone(
  zone: string | null | undefined,
  warn: (message: string) => void = (m) => console.warn(m),
): boolean {
  if (zone === undefined || zone === null) return false;
  if (!isValidTimezone(zone)) {
    warn(`[Daemon] Invalid timezone "${String(zone)}" in config - process time zone left as it was`);
    return false;
  }
  process.env.TZ = zone;
  return true;
}

/**
 * Config reload: when the file's zone differs from the live one and is
 * valid, take it into the live config, the process zone and the cron zone
 * (`setCron`), so the notch and the schedules keep one clock. A zone that
 * is gone from the file, or invalid, changes nothing. Returns whether the
 * zone changed.
 */
export function reloadProcessTimezone(
  config: { timezone?: string },
  next: unknown,
  setCron: (zone: string) => void,
  warn: (message: string) => void = (m) => console.warn(m),
): boolean {
  if (next === undefined || next === null || next === config.timezone) return false;
  if (!isValidTimezone(next)) {
    warn(`[Daemon] Invalid timezone "${String(next)}" in config - process time zone left as it was`);
    return false;
  }
  setCron(next);
  config.timezone = next;
  process.env.TZ = next;
  return true;
}
