import { expect, test } from 'bun:test';
import { PIECE_ICONS } from '../workflows/pieces-library/icons-generated.ts';
import { catalogEntry, CONNECTOR_CATALOG, CONNECTOR_CATEGORIES } from './catalog.ts';
import { parseConnectorConfig } from './store.ts';

test('every service in the directory can be added as it is written, has a logo in the app, and is there once', () => {
  expect(new Set(CONNECTOR_CATALOG.map((entry) => entry.id)).size).toBe(CONNECTOR_CATALOG.length);
  for (const entry of CONNECTOR_CATALOG) {
    expect(new URL(entry.url).protocol).toBe('https:');
    expect(parseConnectorConfig({ name: entry.name, transport: 'http', url: entry.url }, null).name).toBe(entry.name);
    expect({ id: entry.id, logo: entry.logo }).toEqual({ id: entry.id, logo: PIECE_ICONS[entry.id]! });
    expect(entry.access === 'key').toBe(!!entry.key);
    expect(entry.ask.length).toBeGreaterThan(1);
  }
  for (const category of CONNECTOR_CATEGORIES) expect(CONNECTOR_CATALOG.some((entry) => entry.category === category)).toBe(true);
  expect(catalogEntry('constructor')).toBeNull();
});
