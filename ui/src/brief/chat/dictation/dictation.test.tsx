import { afterAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost:4396/" });
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => GlobalRegistrator.unregister());

class Recognition {
  static made: Recognition[] = [];
  continuous = false; interimResults = false; lang = ""; aborted = false;
  onresult: ((event: unknown) => void) | null = null; onerror: ((event: unknown) => void) | null = null; onend: (() => void) | null = null;
  constructor() { Recognition.made.push(this); }
  start() {} abort() { this.aborted = true; }
  hear(...parts: [string, boolean][]) { this.onresult?.({ results: parts.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal })) }); }
}
let stopped = 0, refuse: string | null = null;
beforeEach(() => {
  Recognition.made = []; stopped = 0; refuse = null;
  (window as any).SpeechRecognition = Recognition;
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => {
    if (refuse) throw Object.assign(new Error(refuse), { name: refuse });
    return { getTracks: () => [{ stop: () => { stopped++; } }] };
  } } });
});
async function mount() {
  const React = await import("react"), { createRoot } = await import("react-dom/client"), { useDictation } = await import("./useDictation");
  const failures: [string, string][] = [], root = createRoot(document.createElement("div"));
  let now!: ReturnType<typeof useDictation>;
  function Probe() { now = useDictation((words, reason) => { failures.push([words, reason]); }); return null; }
  const act = (fn: () => unknown) => React.act(async () => { await fn(); });
  await act(() => root.render(<Probe />));
  return { act, failures, get now() { return now; }, close: () => act(() => root.unmount()) };
}

test("words show while they are spoken and are handed over once, with the microphone off", async () => {
  const probe = await mount(); await probe.act(() => probe.now.start());
  const ear = Recognition.made[0]!; expect([ear.continuous, ear.interimResults]).toEqual([true, true]);
  await probe.act(() => ear.hear(["move my", false])); expect([probe.now.settled, probe.now.interim]).toEqual(["", "move my"]);
  await probe.act(() => ear.hear(["move my call", true], ["to four", false])); expect([probe.now.settled, probe.now.interim]).toEqual(["move my call", "to four"]);
  let words = ""; await probe.act(() => { words = probe.now.end(); });
  expect(words).toBe("move my call to four"); expect(probe.now.on).toBe(false); expect(stopped).toBe(1); expect(ear.aborted).toBe(true);
  await probe.act(() => ear.hear(["late words", true])); expect(probe.now.on).toBe(false);
  await probe.close();
});

test("a silence does not end it: listening goes on and keeps the earlier words", async () => {
  const probe = await mount(); await probe.act(() => probe.now.start());
  await probe.act(() => Recognition.made[0]!.hear(["first part", true])); await probe.act(() => Recognition.made[0]!.onend!());
  expect(Recognition.made).toHaveLength(2);
  await probe.act(() => Recognition.made[1]!.hear(["second part", true])); expect(probe.now.settled).toBe("first part second part");
  await probe.close(); expect(stopped).toBe(1);
});

test("a blocked microphone and a lost connection are said plainly, and spoken words survive", async () => {
  const probe = await mount(); refuse = "NotAllowedError"; await probe.act(() => probe.now.start());
  expect(probe.failures).toEqual([["", "Microphone access is off. Allow it in your browser, then try again."]]); expect(probe.now.on).toBe(false);
  refuse = null; await probe.act(() => probe.now.start());
  await probe.act(() => Recognition.made[0]!.hear(["keep this", false])); await probe.act(() => Recognition.made[0]!.onerror!({ error: "network" }));
  expect(probe.failures[1]).toEqual(["keep this", "Speech could not be turned into words. Check your connection and try again."]); expect(stopped).toBe(1);
  await probe.close();
});

test("spoken words join the draft with one space", async () => {
  const { withSpoken } = await import("./useDictation");
  expect([withSpoken("", "hello"), withSpoken("Say", "hello"), withSpoken("Say ", "hello"), withSpoken("Say", "")]).toEqual(["hello", "Say hello", "Say hello", "Say"]);
});
