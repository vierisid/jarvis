/**
 * The "never watch" lists the desktop apps last told this brain (notch.where),
 * kept after a desktop app goes away (review4 D2).
 *
 * The list is the machine's (docs/notch/README.md 46) and the desktop app is
 * what refuses the agent's clicks and keys there (sidecar/desktop_never.go).
 * With no desktop app connected the brain acts on its own machine through its
 * local controller, which asks no one: this is what it asks instead. Only the
 * list of the desktop app on this same machine counts (review4b F3): the one
 * enrolled, not revoked, whose reported hostname is this host's. A list from
 * another machine says nothing about this one. Only in memory: a brain
 * started while no desktop app is connected has heard none.
 */

const lists = new Map<string, readonly string[]>();

/** What one desktop app's list now is (entries as notch.where gives them: app keys and `site:` entries). */
export function rememberNeverList(sidecarId: string, never: readonly string[]): void {
  lists.set(sidecarId, [...never]);
}

/** A host's name as it is compared: small letters, without a domain. */
function hostKey(name: unknown): string {
  return typeof name === 'string' ? name.trim().toLowerCase().split('.')[0] ?? '' : '';
}

/**
 * The list of the desktop app on `host`: of the enrolled sidecars given (a
 * revoked one is not among them), those whose hostname is `host`, and of
 * those the ones whose list was heard. Empty when none matches.
 */
export function neverListForHost(sidecars: ReadonlyArray<{ id: string; hostname?: string | null }>, host: string): string[] {
  const here = hostKey(host);
  if (!here) return [];
  const entries: string[] = [];
  for (const sidecar of sidecars) {
    if (hostKey(sidecar.hostname) !== here) continue;
    entries.push(...(lists.get(sidecar.id) ?? []));
  }
  return [...new Set(entries)];
}

export function __forgetNeverListsForTests(): void {
  lists.clear();
}
