import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getCronTimezone, setCronTimezone } from '../lib/cron-scheduler.ts';
import { applyProcessTimezone, reloadProcessTimezone, reloadTimezoneFromFile } from './process-timezone.ts';

// R3-1 (owner, 10 Dec 2026): the brain's wall clock is config.timezone.
describe('the process time zone follows config.timezone', () => {
  const was = process.env.TZ;
  afterEach(() => { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; });
  const moment = Date.UTC(2026, 11, 14, 14, 0); // Monday 14:00 UTC = 09:00 in New York

  test('a valid zone becomes the process zone, and local hours read in it', () => {
    process.env.TZ = 'UTC';
    expect(new Date(moment).getHours()).toBe(14);
    expect(applyProcessTimezone('America/New_York', () => {})).toBe('America/New_York');
    expect(process.env.TZ).toBe('America/New_York');
    expect(new Date(moment).getHours()).toBe(9);
  });

  test('an invalid zone leaves TZ alone and is logged; an absent one does nothing', () => {
    process.env.TZ = 'UTC';
    const said: string[] = [];
    expect(applyProcessTimezone('Mars/Olympus', (m) => said.push(m))).toBeNull();
    expect(applyProcessTimezone(' Europe/Rome', (m) => said.push(m))).toBeNull();
    expect(applyProcessTimezone(undefined, (m) => said.push(m))).toBeNull();
    expect(process.env.TZ).toBe('UTC');
    expect(said).toHaveLength(2);
  });

  // Review 3 H2: Bun's TZ takes only exact names; Intl takes more.
  test('a zone is made canonical before it is set, and one the runtime would not take is refused', () => {
    process.env.TZ = 'UTC';
    expect(applyProcessTimezone('europe/rome', () => {})).toBe('Europe/Rome');
    expect(process.env.TZ).toBe('Europe/Rome');
    expect(new Date(moment).getHours()).toBe(15);
    process.env.TZ = 'UTC';
    const said: string[] = [];
    expect(applyProcessTimezone('+01:00', (m) => said.push(m))).toBeNull();
    expect(process.env.TZ).toBe('UTC');
    expect(new Date(moment).getHours()).toBe(14);
    expect(said).toHaveLength(1);
    // A reload moves the cron zone to the canonical name, and never to one the process did not take.
    const config = { timezone: 'UTC' };
    const cron: string[] = [];
    expect(reloadProcessTimezone(config, '+01:00', (z) => cron.push(z), () => {})).toBe(false);
    expect(cron).toEqual([]);
    expect(reloadProcessTimezone(config, 'EUROPE/ROME', (z) => cron.push(z))).toBe(true);
    expect(cron).toEqual(['Europe/Rome']);
    expect(config.timezone).toBe('Europe/Rome');
    expect(new Date(moment).getHours()).toBe(15);
    expect(reloadProcessTimezone(config, 'europe/rome', (z) => cron.push(z))).toBe(false);
  });

  test('a reload with a changed valid zone moves the config, process and cron zones together', () => {
    process.env.TZ = 'America/New_York';
    const config = { timezone: 'America/New_York' };
    const cron: string[] = [];
    expect(reloadProcessTimezone(config, 'America/New_York', (z) => cron.push(z))).toBe(false);
    expect(reloadProcessTimezone(config, undefined, (z) => cron.push(z))).toBe(false);
    expect(reloadProcessTimezone(config, 'Nowhere/Land', (z) => cron.push(z), () => {})).toBe(false);
    expect(cron).toEqual([]);
    expect(reloadProcessTimezone(config, 'Europe/Rome', (z) => cron.push(z))).toBe(true);
    expect(config.timezone).toBe('Europe/Rome');
    expect(process.env.TZ).toBe('Europe/Rome');
    expect(cron).toEqual(['Europe/Rome']);
    expect(new Date(moment).getHours()).toBe(15);
  });

  // A source check, by necessity: short of booting the whole daemon, the order
  // of its start is only seen in its source. The reload is held by behaviour below.
  test('the daemon sets it before the notch is made, and on a config reload', () => {
    const src = readFileSync(join(import.meta.dir, 'index.ts'), 'utf8');
    const set = src.indexOf('applyProcessTimezone(jarvisConfig.timezone)');
    const made = src.indexOf('createNotch({');
    expect(set).toBeGreaterThan(0);
    expect(made).toBeGreaterThan(set);
    const reload = src.indexOf('reloadSystemSections: async');
    expect(src.indexOf('reloadTimezoneFromFile(cfg, systemConfigPath)', reload)).toBeGreaterThan(reload);
  });

  // Review 3 H6: the reload half, run as the daemon runs it, against a config file.
  test('a reload reads the zone from the system config file and moves the config, process and cron zones', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-tz-reload-'));
    const file = join(dir, 'config.yaml');
    try {
      process.env.TZ = 'UTC';
      setCronTimezone('UTC');
      const config = { timezone: 'UTC' };
      await Bun.write(file, 'timezone: europe/rome\n');
      expect(await reloadTimezoneFromFile(config, file)).toBe(true);
      expect(config.timezone).toBe('Europe/Rome');
      expect(process.env.TZ).toBe('Europe/Rome');
      expect(getCronTimezone()).toBe('Europe/Rome');
      expect(new Date(moment).getHours()).toBe(15);
      // Unchanged, gone from the file, not a zone, or a file that cannot be read: nothing moves.
      expect(await reloadTimezoneFromFile(config, file)).toBe(false);
      await Bun.write(file, 'other: 1\n');
      expect(await reloadTimezoneFromFile(config, file)).toBe(false);
      await Bun.write(file, 'timezone: "+01:00"\n');
      expect(await reloadTimezoneFromFile(config, file, () => {})).toBe(false);
      await Bun.write(file, 'timezone: [unclosed\n');
      expect(await reloadTimezoneFromFile(config, file)).toBe(false);
      expect(process.env.TZ).toBe('Europe/Rome');
      expect(getCronTimezone()).toBe('Europe/Rome');
      expect(config.timezone).toBe('Europe/Rome');
    } finally {
      setCronTimezone(null);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
