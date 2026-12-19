import { useSyncExternalStore } from "react";

/** The bootstrapped root attribute is the single in-page theme source. */
export type Theme = "light" | "dark";
const KEY = "jarvis-theme";
const CHANGE = "jarvis-theme-change";
/** What a person picks. "system" is the absence of a stored choice, which the before-paint bootstrap already reads that way. */
export type ThemeChoice = Theme | "system";
/** The choice while storage is inaccessible; otherwise storage is the only record. */
let unsaved: ThemeChoice | null = null;
const valid = (value: unknown): value is Theme =>
  value === "light" || value === "dark";
function currentTheme(): Theme {
  return typeof document !== "undefined" &&
    document.documentElement.getAttribute("data-theme") === "dark"
    ? "dark"
    : "light";
}
function systemTheme(): Theme {
  return typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}
function currentChoice(): ThemeChoice {
  if (unsaved) return unsaved;
  try {
    const stored = window.localStorage.getItem(KEY);
    return valid(stored) ? stored : "system";
  } catch {
    return currentTheme();
  }
}
function setThemeChoice(next: ThemeChoice) {
  if (next !== "system") return setTheme(next);
  document.documentElement.setAttribute("data-theme", systemTheme());
  try {
    localStorage.removeItem(KEY);
    unsaved = null;
  } catch {
    unsaved = "system";
  }
  window.dispatchEvent(new Event(CHANGE));
}
function setTheme(next?: Theme) {
  if (typeof document === "undefined") return;
  const theme = next ?? (currentTheme() === "dark" ? "light" : "dark");
  if (!valid(theme)) return;
  document.documentElement.setAttribute("data-theme", theme);
  try {
    localStorage.setItem(KEY, theme);
    unsaved = null;
  } catch {
    /* In-memory appearance still works. */
    unsaved = theme;
  }
  window.dispatchEvent(new Event(CHANGE));
}
function subscribe(changed: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key !== KEY && event.key !== null) return;
    let stored: string | null;
    try {
      if (event.storageArea && event.storageArea !== window.localStorage)
        return;
      // Events may be queued behind a newer choice in this or another tab.
      stored = window.localStorage.getItem(KEY);
    } catch {
      // Keep the in-memory choice when storage is inaccessible.
      return;
    }
    // Storage removal/clear uses the same fallback as the before-paint bootstrap.
    document.documentElement.setAttribute(
      "data-theme",
      valid(stored) ? stored : systemTheme(),
    );
    changed();
  };
  // Without a choice of its own the page follows the computer as it changes, not only at the next load.
  const system = typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;
  const follow = () => {
    if (currentChoice() !== "system") return;
    document.documentElement.setAttribute("data-theme", systemTheme());
    changed();
  };
  system?.addEventListener?.("change", follow);
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  window.addEventListener(CHANGE, changed);
  window.addEventListener("storage", storage);
  return () => {
    observer.disconnect();
    system?.removeEventListener?.("change", follow);
    window.removeEventListener(CHANGE, changed);
    window.removeEventListener("storage", storage);
  };
}
/** Existing top-bar toggles and Brief selectors share this API and storage key. */
export function useTheme(): [Theme, (next?: Theme) => void] {
  return [
    useSyncExternalStore(subscribe, currentTheme, () => "light"),
    setTheme,
  ];
}
/** Light, dark or the computer's own, for the appearance menu. */
export function useThemeChoice(): [ThemeChoice, (next: ThemeChoice) => void] {
  return [
    useSyncExternalStore(subscribe, currentChoice, () => "system"),
    setThemeChoice,
  ];
}
