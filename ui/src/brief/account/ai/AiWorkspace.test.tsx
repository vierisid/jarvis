import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";
import type { AiData } from "./AiWorkspace";
import type { LLMConfig } from "../../../v2/rooms/settings/useSettingsData";

let React: typeof import("react"), createRoot: (typeof import("react-dom/client"))["createRoot"];
let AiView: (typeof import("./AiWorkspace"))["AiView"], AiWorkspace: (typeof import("./AiWorkspace"))["AiWorkspace"];
let host: HTMLElement, root: Root, calls: unknown[][];
beforeAll(async () => {
  GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  ({ AiView, AiWorkspace } = await import("./AiWorkspace"));
});
afterAll(() => GlobalRegistrator.unregister());
beforeEach(() => { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); calls = []; });
afterEach(async () => { await React.act(async () => root.unmount()); host.remove(); });

const text = (node: Element) => (node.getAttribute("aria-label") ?? node.querySelector(".brief-button__label")?.textContent ?? node.textContent)?.trim();
const button = (label: string) => {
  const found = [...host.querySelectorAll("button")].find(node => text(node) === label);
  if (!found) throw Error(`Missing ${label}`);
  return found;
};
const click = (label: string) => React.act(async () => { button(label).click(); await Promise.resolve(); });
const field = <T extends HTMLElement>(label: string) => {
  const found = [...host.querySelectorAll("label")].find(node => node.textContent === label);
  if (!found) throw Error(`Missing field ${label}`);
  return document.getElementById(found.htmlFor) as unknown as T;
};
const type = (label: string, value: string) => React.act(async () => {
  const input = field<HTMLInputElement | HTMLSelectElement>(label);
  const proto = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  await Promise.resolve();
});
const llm = (over: Partial<LLMConfig> = {}): LLMConfig => ({
  providers: { anthropic: { kind: "anthropic", has_api_key: true }, openai: { kind: "openai", has_api_key: false } },
  default: "anthropic:claude-a", mode: "single", tiers: { conversation: null, high: null, medium: null, low: null },
  available_kinds: ["anthropic", "openai"], ...over,
});
const data = (config: LLMConfig | null = llm(), over: Partial<AiData> = {}): AiData => {
  const call = (name: string) => async (...args: unknown[]) => { calls.push([name, ...args]); return { ok: true, message: "" }; };
  return {
    llm: config, providers: config?.providers ?? {},
    models: name => name === "anthropic" ? ["claude-a", "claude-b"] : name === "openai" ? ["gpt-a"] : [],
    catalogStatus: {}, retryCatalogs: () => { calls.push(["retry"]); },
    saveProvider: call("save"), removeProvider: call("remove"), testProvider: call("test"),
    setDefault: call("default"), setTier: call("tier"), setMode: call("mode"), ...over,
  };
};
const show = (node: import("react").ReactNode) => React.act(async () => root.render(<div className="brief-root">{node}</div>));

test("the model is one dropdown grouped by provider, saved as it is picked, with a typed name for one the list lacks", async () => {
  await show(<AiView data={data()} />);
  expect([...host.querySelectorAll("h2")].map(node => node.textContent)).toEqual(["Model", "Providers", "Models by task"]);
  const select = field<HTMLSelectElement>("Model");
  expect(select.value).toBe("anthropic:claude-a");
  expect([...select.querySelectorAll("optgroup")].map(group => group.label)).toEqual(["Anthropic", "OpenAI"]);
  await type("Model", "openai:gpt-a");
  await click("Clear Model");
  expect(calls).toEqual([["default", "openai:gpt-a"], ["default", null]]);
  expect(host.textContent).toContain("Model cleared.");
  await type("Model", "__other__");
  await type("Model: provider", "openai");
  await type("Model: model name", " gpt-new ");
  await click("Use");
  expect(calls[2]).toEqual(["default", "openai:gpt-new"]);
});

test("with no provider the page asks for one and offers no model to pick", async () => {
  await show(<AiView data={data(llm({ providers: {}, default: null }))} />);
  expect(host.textContent).toContain("Add a provider below first.");
  expect(host.textContent).toContain("No provider yet. Add one to give Pillow a model.");
  expect(host.querySelector("select")).toBeNull();
  await show(<AiView data={data(null)} />);
  expect(host.textContent).toContain("Loading");
});

test("a provider says in plain words where it stands, is removed only after a second click, and is edited in its own row", async () => {
  await show(<AiView data={data()} />);
  const rows = [...host.querySelectorAll("#ai-providers-heading + ul > li")].map(row => row.textContent);
  expect(rows[0]).toContain("AnthropicReady");
  expect(rows[1]).toContain("OpenAIKey missing");
  await click("Remove OpenAI");
  expect(calls).toEqual([]);
  await click("Remove now");
  expect(calls).toEqual([["remove", "openai"]]);
  await click("Edit Anthropic");
  expect(button("Save").disabled).toBe(true);
  await type("API key", "test-key");
  await click("Test");
  expect(host.textContent).toContain("Connected.");
  await click("Save");
  expect(calls.slice(1)).toEqual([
    ["test", "anthropic", { kind: "anthropic", apiKey: "test-key", baseUrl: "", authHeader: "" }],
    ["save", "anthropic", { api_key: "test-key", base_url: "", auth_header: "" }],
  ]);
  expect(host.textContent).toContain("Provider saved.");
  expect(host.querySelector(".brief-ai-form")).toBeNull();
});

test("adding a provider asks only for what it needs, and for a name only when its kind is already there", async () => {
  await show(<AiView data={data(llm(), { saveProvider: async (...args) => { calls.push(["save", ...args]); return { ok: false, message: "HTTP 500" }; } })} />);
  await click("Add provider");
  expect(field<HTMLInputElement>("Name").placeholder).toBe("anthropic");
  expect(host.textContent).toContain("You already have one with this name.");
  expect(button("Add").disabled).toBe(true);
  await type("Provider", "ollama");
  expect([...host.querySelectorAll(".brief-ai-form label")].map(node => node.textContent)).toEqual(["Provider", "Address"]);
  await type("Address", "http://localhost:11434");
  await click("Add");
  expect(calls).toEqual([["save", "ollama", { kind: "ollama", base_url: "http://localhost:11434" }]]);
  expect(host.textContent).toContain("That did not work: HTTP 500");
  expect(host.querySelector(".brief-ai-form")).not.toBeNull();
});

test("one switch turns on a model for each task, and an empty task says what it runs on", async () => {
  await show(<AiView data={data()} />);
  expect(host.textContent).not.toContain("Hard tasks");
  await click("Use different models for different tasks");
  expect(calls).toEqual([["mode", "multi-tier"]]);
  await show(<AiView data={data(llm({ mode: "multi-tier", tiers: { conversation: "openai:gpt-a", high: null, medium: null, low: null } }))} />);
  expect([...host.querySelectorAll("#ai-tasks-heading + ul h3")].map(node => node.textContent))
    .toEqual(["Use different models for different tasks", "Chat", "Hard tasks", "Everyday tasks", "Quick tasks"]);
  expect(field<HTMLSelectElement>("Chat").value).toBe("openai:gpt-a");
  expect(field<HTMLSelectElement>("Hard tasks").selectedOptions[0]?.textContent).toBe("Uses the model above");
  await type("Quick tasks", "anthropic:claude-b");
  expect(calls[1]).toEqual(["tier", "low", "anthropic:claude-b"]);
});

test("on a hosted plan the AI model page names Pillow AI and offers nothing to set up", async () => {
  await show(<AiWorkspace managed={{ model: "Pillow Smart" }} />);
  expect(host.querySelector("h1")?.textContent).toBe("AI model");
  expect(host.textContent).toContain("Included with your plan. Model: Pillow Smart.");
  expect(host.querySelector("button, input, select")).toBeNull();
});
