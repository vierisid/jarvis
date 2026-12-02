// Arrival notices: one `notifications/jarvis/arrival` notification for each
// message or task assigned to this process's instance, the moment the
// dispatcher assigns it. The brain reads what arrived with its own reads
// (../engine-read.ts); the notice only says that something did (../link.ts).
//
// The params are identifiers only: kind, item id, whether it waits for
// approval. Never text, titles, instructions or names: nothing a contact
// wrote reaches the brain this way.

import type { DispatchEvent } from '@collab-mcp/client-core';
import { fromDispatchItem, type ServerExtension, type ServerExtensionHost } from '@collab-mcp/connector-core';

export const ARRIVAL_NOTIFICATION = 'notifications/jarvis/arrival';
const MAX_REMEMBERED = 1000;

export interface ArrivalNotice {
  kind: 'message' | 'task';
  item_id: string;
  needs_approval: 'true' | 'false';
}

type ArrivalHost = Pick<ServerExtensionHost, 'instanceId' | 'dispatcher' | 'itemKind' | 'claim'>;

/** The notice for an item assigned to this instance, or undefined. */
export function arrivalFor(event: DispatchEvent, host: ArrivalHost): ArrivalNotice | undefined {
  const mine = host.instanceId();
  if (!mine || event.instanceId !== mine || !event.itemId || !event.senderDeviceId) return undefined;
  if (event.type !== 'assigned' && event.type !== 'reassigned') return undefined;
  const item = host.dispatcher.getItem({ senderDeviceId: event.senderDeviceId, itemId: event.itemId });
  if (!item || item.assignedInstanceId !== mine || item.state !== 'assigned') return undefined;
  let kind: string | undefined;
  try {
    kind = host.itemKind(item);
  } catch {
    kind = undefined;
  }
  const summary = fromDispatchItem(item, kind);
  // Status traffic is read with the next look at the inbox.
  if (summary.kind === 'signal') return undefined;
  try {
    if (!host.claim(item)) return undefined;
  } catch {
    // unusable state: announce anyway (at worst twice, never never)
  }
  return {
    kind: summary.kind === 'task' ? 'task' : 'message',
    item_id: item.itemId,
    needs_approval: summary.needsApproval ? 'true' : 'false',
  };
}

/** The server extension that sends the notices. */
export const arrivalsExtension: ServerExtension = (host) => {
  const sent = new Set<string>();
  const unsubscribe = host.dispatcher.subscribe((event) => {
    let notice: ArrivalNotice | undefined;
    try {
      notice = arrivalFor(event, host);
    } catch {
      return;
    }
    if (!notice) return;
    const key = `${event.instanceId}/${event.itemId}`;
    if (sent.has(key)) return;
    sent.add(key);
    if (sent.size > MAX_REMEMBERED) {
      const oldest = sent.values().next().value;
      if (oldest !== undefined) sent.delete(oldest);
    }
    host.mcp.server.notification({ method: ARRIVAL_NOTIFICATION, params: { ...notice } }).catch(() => {
      // The brain is gone or not listening: it reads the inbox anyway.
    });
  });
  return { close: unsubscribe };
};
