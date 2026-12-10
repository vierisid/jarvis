import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyProcessTimezone, reloadProcessTimezone } from './process-timezone.ts';

// R3-1 (owner, 10 Dec 2026): the brain's wall clock is config.timezone.
describe('the process time zone follows config.timezone', () => {
  const was = process.env.TZ;
  afterEach(() => { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; });
  const moment = Date.UTC(2026, 11, 14, 14, 0); // Monday 14:00 UTC = 09:00 in New York

  test('a valid zone becomes the process zone, and local hours read in it', () => {
    process.env.TZ = 'UTC';
    expect(new Date(moment).getHours()).toBe(14);
    expect(applyProcessTimezone('America/New_York', () => {})).toBe(true);
    expect(process.env.TZ).toBe('America/New_York');
    expect(new Date(moment).getHours()).toBe(9);
  });

  test('an invalid zone leaves TZ alone and is logged; an absent one does nothing', () => {
    process.env.TZ = 'UTC';
    const said: string[] = [];
    expect(applyProcessTimezone('Mars/Olympus', (m) => said.push(m))).toBe(false);
    expect(applyProcessTimezone(' Europe/Rome', (m) => said.push(m))).toBe(false);
    expect(applyProcessTimezone(undefined, (m) => said.push(m))).toBe(false);
    expect(process.env.TZ).toBe('UTC');
    expect(said).toHaveLength(2);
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

  test('the daemon sets it before the notch is made, and on a config reload', () => {
    const src = readFileSync(join(import.meta.dir, 'index.ts'), 'utf8');
    const set = src.indexOf('applyProcessTimezone(jarvisConfig.timezone)');
    const made = src.indexOf('createNotch({');
    expect(set).toBeGreaterThan(0);
    expect(made).toBeGreaterThan(set);
    const reload = src.indexOf('reloadSystemSections: async');
    expect(src.indexOf('reloadProcessTimezone(cfg, raw?.timezone, setCronTimezone)', reload)).toBeGreaterThan(reload);
  });
});
