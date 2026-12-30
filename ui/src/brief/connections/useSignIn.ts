import { useCallback, useEffect, useRef, useState } from "react";
import type { CustomConnector, CustomConnectorsPort, CustomRefusal, SignInTarget } from "./custom";

/** How often the list is read while the person is at the service's page. */
const LOOK_MS = 2_000;
/** The server forgets an attempt after ten minutes, so waiting longer is no use. */
const GIVE_UP_MS = 10 * 60_000;
export type SignInState = { step: "idle" } | { step: "opening" } | { step: "waiting"; page: string; blocked: boolean } | { step: "failed"; message: string; kind?: string };

/**
 * Signing in happens on the service's own page, in another tab. This opens it, and then watches Pillow's own list until
 * the connector is there: that list is the only thing that says it worked, never the tab.
 */
export function useSignIn(port: CustomConnectorsPort | undefined, onDone: (connector: CustomConnector) => void) {
  const [state, setState] = useState<SignInState>({ step: "idle" });
  const target = useRef<SignInTarget | null>(null), before = useRef<string[]>([]), run = useRef(0), done = useRef(onDone);
  done.current = onDone;
  const cancel = useCallback(() => { run.current++; setState({ step: "idle" }); }, []);
  useEffect(() => () => { run.current++; }, []);

  const start = useCallback(async (to: SignInTarget): Promise<CustomRefusal | null> => {
    if (!port) return null;
    const mine = ++run.current;
    target.current = to; setState({ step: "opening" });
    // Browsers only allow a new tab in the click itself, so it opens empty and gets its address once that is known.
    const tab = window.open("about:blank", "_blank");
    const fail = (refusal: CustomRefusal) => { tab?.close(); if (mine === run.current) setState({ step: "failed", message: refusal.message, kind: refusal.kind }); return refusal; };
    try {
      before.current = (await port.read()).connectors.map((row) => row.id);
      const answer = await port.signIn(to);
      if (mine !== run.current) { tab?.close(); return null; }
      if (!answer.ok) return fail(answer);
      if ("connector" in answer) { tab?.close(); setState({ step: "idle" }); done.current(answer.connector); return null; }
      const page = new URL(answer.authorize);
      if (page.protocol !== "https:" && page.protocol !== "http:") return fail({ ok: false, message: "This service sent an address that is not a web page." });
      if (tab) { tab.opener = null; tab.location.href = page.href; }
      setState({ step: "waiting", page: page.href, blocked: !tab });
      return null;
    } catch { return fail({ ok: false, message: "Pillow did not answer. Try again." }); }
  }, [port]);

  useEffect(() => {
    if (state.step !== "waiting" || !port) return;
    const mine = run.current, since = Date.now(), to = target.current!;
    const look = async () => {
      const list = await port.read().catch(() => null);
      if (!list || mine !== run.current) return;
      const found = list.connectors.find((row) => "id" in to ? row.id === to.id && row.transport === "http" && row.signedIn : !before.current.includes(row.id)
        && row.transport === "http" && ("service" in to ? row.service === to.service : row.url === to.url));
      if (found) { run.current++; setState({ step: "idle" }); done.current(found); }
      else if (Date.now() - since > GIVE_UP_MS) { run.current++; setState({ step: "failed", message: "The sign-in took too long. Start again." }); }
    };
    const timer = setInterval(() => void look(), LOOK_MS);
    // The page the person comes back to says so, which saves the wait. What it says is not trusted: the list is.
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("pillow-connector");
    if (channel) channel.onmessage = (event) => { if (event.data === "failed") { if (mine === run.current) { run.current++; setState({ step: "failed", message: "The sign-in was not finished, so nothing was connected." }); } } else void look(); };
    window.addEventListener("focus", look);
    return () => { clearInterval(timer); channel?.close(); window.removeEventListener("focus", look); };
  }, [state, port]);
  return { state, start, cancel };
}
