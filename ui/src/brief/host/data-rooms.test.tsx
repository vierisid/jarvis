import { afterAll, beforeAll, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { BriefCapabilities } from '../../../../src/brief/capabilities';
import { BriefReconciliationClient } from '../reconciliation/client';
import { createHostTransport } from './http';
import { CompanionContext } from '../shell/pebble-layout/PebbleCompanion';
import { NeedsYouContext, type NeedsYouState } from './needs-you';
import { GETTING_STARTED_IDS } from '../../../../src/brief/getting-started-contract';

let React: typeof import('react'), createRoot: typeof import('react-dom/client').createRoot, Rooms: typeof import('./data-rooms');
beforeAll(async () => {
  GlobalRegistrator.register({ url: 'http://localhost:3199/' });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import('react'); ({ createRoot } = await import('react-dom/client')); Rooms = await import('./data-rooms');
});
afterAll(() => GlobalRegistrator.unregister());

test('Needs you never shows an all-clear while the independent permission list has cards or an unknown status', () => {
  const snap = (state: string, data: unknown, extra: object = {}) => ({ state, data, refreshing: false, reason: null, ...extra }) as any;
  expect(Rooms.onlyOtherDecisions(snap('empty', null), 2)).toBe(true);
  expect(Rooms.onlyOtherDecisions(snap('stale', null, { refreshing: true }), 2)).toBe(true);
  expect(Rooms.onlyOtherDecisions(snap('ready', [{ actions: [] }]), 0)).toBe(true);
  expect(Rooms.onlyOtherDecisions(snap('ready', [{ actions: ['approve'] }]), 2)).toBe(false);
  expect(Rooms.onlyOtherDecisions(snap('empty', null), 0)).toBe(false);
  // An unknown (loading or failed) permission list is not an all-clear.
  expect(Rooms.onlyOtherDecisions(snap('empty', null), null)).toBe(true);
  // A document read that is loading or failed keeps its own room and status.
  expect(Rooms.onlyOtherDecisions(snap('loading', null), 2)).toBe(false);
  expect(Rooms.onlyOtherDecisions(snap('unavailable', null, { reason: 'down' }), 2)).toBe(false);
  expect(Rooms.onlyOtherDecisions(snap('stale', [{ actions: [] }], { reason: 'down' }), 2)).toBe(false);
});

test('day bars are labelled with the short weekday and carry the full date', () => {
  expect(Rooms.dayLabels('2026-11-09').label).toBe('Mon'); expect(Rooms.dayLabels('2026-11-09').title).toContain('2026');
  expect(Rooms.dayLabels('2026-11-15').label).toBe('Sun'); expect(Rooms.dayLabels('nope')).toEqual({ label: 'nope', title: 'nope' });
});
test('a link names a document request only while the Needs you document list shows it as actionable', () => {
  const snap = (state: string, data: unknown) => ({ state, data, refreshing: false, reason: null }) as any;
  const doc = (approvalId: string, actions: string[]) => ({ actions, paper: { decision: { approval: { approvalId } } } });
  expect(Rooms.namedInDocuments(snap('ready', [doc('a', ['approve'])]), 'a')).toBe(true);
  // An answered document request stays in the read without actions; the document room hides it, so it is gone.
  expect(Rooms.namedInDocuments(snap('ready', [doc('a', [])]), 'a')).toBe(false);
  expect(Rooms.namedInDocuments(snap('ready', [doc('b', ['approve'])]), 'a')).toBe(false);
  expect(Rooms.namedInDocuments(snap('empty', null), 'a')).toBe(false);
  // Until the document read settles, it may still hold the request.
  expect(Rooms.namedInDocuments(snap('loading', null), 'a')).toBe(true);
  expect(Rooms.namedInDocuments(snap('ready', [doc('a', ['approve'])]), undefined)).toBe(false);
});
test('Today counts document decisions only from a settled read or cached rows', () => {
  const snap = (state: string, data: unknown, extra: object = {}) => ({ state, data, asOf: 1, refreshing: false, reason: null, ...extra }) as any;
  expect(Rooms.settledDocuments(snap('empty', null))).toEqual([]);
  expect(Rooms.settledDocuments(snap('ready', [{ actions: [{}] }]))).toEqual([{ actions: [{}] }]);
  expect(Rooms.settledDocuments(snap('stale', [{ actions: [{}] }], { reason: 'down' }))).toEqual([{ actions: [{}] }]);
  expect(Rooms.settledDocuments(snap('stale', null, { refreshing: true }))).toEqual([]);
  expect(Rooms.settledDocuments(snap('loading', null, { asOf: null }))).toBeNull();
  expect(Rooms.settledDocuments(snap('unavailable', null, { reason: 'down' }))).toBeNull();
  expect(Rooms.settledDocuments(snap('stale', null, { reason: 'down' }))).toBeNull();
});
