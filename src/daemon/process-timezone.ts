/**
 * The brain's wall clock is the owner's (owner, 10 Dec 2026, R3-1).
 *
 * A hosted brain runs on a UTC machine while its schedules fire in
 * config.timezone. Every local-time reading in the process (the notch's
 * evening line, its day boundary, an agent's weeks, Today, "tomorrow")
 * uses the process zone, so the daemon sets process.env.TZ to
 * config.timezone at start, before the notch is made, and again on a
 * config reload when the zone changes. Bun honours a runtime TZ change,
 * but only for an exact zone name: "europe/rome" or "+01:00" pass Intl and
 * are silently ignored as TZ. So the name is made canonical first, and the
 * change is checked to have taken before the cron zone follows it.
 */

import { readRawConfigFile } from '../config/loader.ts';
import { setCronTimezone } from '../lib/cron-scheduler.ts';

/** The canonical IANA name of `zone` ("europe/rome" -> "Europe/Rome"), or null when it is not one. */
export function canonicalTimezone(zone: unknown): string | null {
  if (typeof zone !== 'string' || !zone.trim() || zone !== zone.trim()) return null;
  // An offset ("+01:00") is accepted by Intl but is no zone name TZ takes.
  if (!/^[A-Za-z]/.test(zone)) return null;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** Whether `zone` is a usable IANA time zone name. */
export function isValidTimezone(zone: unknown): zone is string {
  return canonicalTimezone(zone) !== null;
}

/** Minutes the zone is behind UTC at `at`, as Date#getTimezoneOffset counts them. */
function zoneOffset(zone: string, at: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(at);
  const n = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return Math.round((Math.floor(at / 1000) * 1000 - wall) / 60_000);
}

/** Whether the process clock now reads in `zone`: its offsets agree in winter and in summer. */
function processReadsIn(zone: string): boolean {
  const year = new Date().getUTCFullYear();
  return [Date.UTC(year, 0, 15, 12), Date.UTC(year, 6, 15, 12)].every((at) => new Date(at).getTimezoneOffset() === zoneOffset(zone, at));
}

/**
 * Set the process zone to `zone`. An invalid zone, or one the runtime does
 * not take, leaves TZ as it was and is logged; an absent one does nothing.
 * Returns the canonical name now in TZ, or null.
 */
export function applyProcessTimezone(
  zone: string | null | undefined,
  warn: (message: string) => void = (m) => console.warn(m),
): string | null {
  if (zone === undefined || zone === null) return null;
  const canon = canonicalTimezone(zone);
  if (!canon) {
    warn(`[Daemon] Invalid timezone "${String(zone)}" in config - process time zone left as it was`);
    return null;
  }
  const was = process.env.TZ;
  process.env.TZ = canon;
  if (!processReadsIn(canon)) {
    if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
    warn(`[Daemon] Timezone "${zone}" in config was not taken by the runtime - process time zone left as it was`);
    return null;
  }
  return canon;
}

/**
 * Config reload: when the file's zone differs from the live one and the
 * process takes it, take it into the live config, the process zone and the
 * cron zone (`setCron`), so the notch and the schedules keep one clock. A
 * zone that is gone from the file, invalid or not taken changes nothing.
 * Returns whether the zone changed.
 */
export function reloadProcessTimezone(
  config: { timezone?: string },
  next: unknown,
  setCron: (zone: string) => void,
  warn: (message: string) => void = (m) => console.warn(m),
): boolean {
  if (next === undefined || next === null) return false;
  const canon = canonicalTimezone(next);
  if (canon && canon === canonicalTimezone(config.timezone) && process.env.TZ === canon) return false;
  const applied = applyProcessTimezone(next as string, warn);
  if (!applied) return false;
  setCron(applied);
  config.timezone = applied;
  return true;
}

/**
 * The reload half as the daemon runs it (SIGHUP, POST /api/config/reload):
 * re-read the zone from the system config file at `configPath` and move
 * the config, process and cron zones to it when it changed. A file that
 * cannot be read changes nothing. Returns whether the zone changed.
 */
export async function reloadTimezoneFromFile(
  config: { timezone?: string },
  configPath: string | undefined,
  warn: (message: string) => void = (m) => console.warn(m),
): Promise<boolean> {
  const raw = await readRawConfigFile(configPath).catch(() => null);
  return reloadProcessTimezone(config, raw?.timezone, setCronTimezone, warn);
}
