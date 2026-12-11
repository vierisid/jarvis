/**
 * The "never watch" lists the desktop apps last told this brain (notch.where),
 * kept after a desktop app goes away (review4 D2).
 *
 * The list is the machine's (docs/notch/README.md 46) and the desktop app is
 * what refuses the agent's clicks and keys there (sidecar/desktop_never.go).
 * With no desktop app connected the brain acts on its own machine through its
 * local controller, which asks no one: this is what it asks instead. Every
 * list heard is kept, by the desktop app that told it, and they are taken
 * together: which of them is this machine's is not known here, and taking one
 * too many refuses, never acts. Only in memory: a brain started while no
 * desktop app is connected has heard none.
 */

const lists = new Map<string, readonly string[]>();

/** What one desktop app's list now is (entries as notch.where gives them: app keys and `site:` entries). */
export function rememberNeverList(sidecarId: string, never: readonly string[]): void {
  lists.set(sidecarId, [...never]);
}

/** Every entry of every list heard, once each. */
export function neverListsHeard(): string[] {
  return [...new Set([...lists.values()].flat())];
}

export function __forgetNeverListsForTests(): void {
  lists.clear();
}
