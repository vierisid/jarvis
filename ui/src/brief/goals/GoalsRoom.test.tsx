import {
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  test,
  expect,
} from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";
import type { BriefShellPort } from "../contracts";
import { FOLLOW_UP } from "../today/preview/fixtures";
import { makeGoalsFixture, GOALS_SCOPE, type GoalExample } from "./fixtures";
import type { GoalsBinding } from "./GoalsRoom";
let React: typeof import("react"),
  createRoot: typeof import("react-dom/client").createRoot,
  Room: typeof import("./GoalsRoom").GoalsRoom;
let host: HTMLDivElement,
  root: Root,
  f: ReturnType<typeof makeGoalsFixture>,
  shell: BriefShellPort;
const wait = () => new Promise((resolve) => setTimeout(resolve, 10));
let originalAnimate: typeof HTMLElement.prototype.animate;
let animated: HTMLElement[] = [];
beforeAll(async () => {
  GlobalRegistrator.register();
  originalAnimate = HTMLElement.prototype.animate;
  HTMLElement.prototype.animate = function () {
    animated.push(this);
    return { finished: Promise.resolve(), cancel() {} } as unknown as Animation;
  };
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  ({ GoalsRoom: Room } = await import("./GoalsRoom"));
});
beforeEach(() => {
  animated = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  f = makeGoalsFixture();
  shell = {
    mode: "preview",
    theme: "light",
    sidebar: "expanded",
    chatOpen: false,
    setTheme: () => {},
    setSidebar: () => {},
    setChatOpen: () => {},
    route: { room: "goals", selection: {} },
    navigate: (route) => {
      shell = { ...shell, route };
    },
  };
});
afterEach(async () => {
  await React.act(async () => root.unmount());
  f.controller.retire();
  host.remove();
});
afterAll(() => {
  HTMLElement.prototype.animate = originalAnimate;
  GlobalRegistrator.unregister();
});
const binding = (): GoalsBinding => ({
  source: "fixture",
  scopeId: GOALS_SCOPE,
  controller: f.controller,
});
async function render(b: GoalsBinding | undefined = binding(), key?: string) {
  await React.act(async () => {
    root.render(<Room key={key} shell={shell} binding={b} />);
    await wait();
  });
}
function button(name: string) {
  return [...host.querySelectorAll("button")].find(
    (b) =>
      (
        b.getAttribute("aria-label") ||
        b.querySelector(".brief-button__label")?.textContent ||
        b.textContent
      )?.trim() === name,
  )!;
}
async function click(name: string) {
  expect(button(name)).toBeTruthy();
  await React.act(async () => {
    button(name).focus();
    button(name).click();
    await wait();
  });
  await render();
}
const openRow = () =>
  host.querySelector<HTMLElement>('.brief-goal-selector[aria-expanded="true"]')!;
async function scenario(example: GoalExample) {
  f.controller.retire();
  f = makeGoalsFixture(example);
  await render();
}
test("approved path, slim progress line, and absence of removed headings", async () => {
  await render();
  expect(host.querySelector("h1")?.textContent).toBe("Goals");
  // The goal's own value is in its row; its three other steps are listed under it.
  expect(host.querySelectorAll(".brief-goal-stage")).toHaveLength(3);
  expect(
    openRow().querySelector(".brief-goal-line")?.getAttribute("aria-label"),
  ).toContain("60% progress");
  for (const removed of [
    "Archive",
    "Wednesday",
    "Tell Pillow",
    "Test workflow",
  ])
    expect(host.textContent).not.toContain(removed);
});
test("selection remains across all eight layouts and returns from completed", async () => {
  await render();
  await click("Sharpen the product story");
  for (const theme of ["light", "dark"] as const)
    for (const sidebar of ["expanded", "rail"] as const)
      for (const chatOpen of [false, true]) {
        shell = { ...shell, theme, sidebar, chatOpen };
        await render();
        expect(
          host.querySelector(".brief-goal-path")?.getAttribute("data-goal-id"),
        ).toBe("fixture-story");
      }
  await click("Get the first 4 pilots ready");
  expect(host.querySelector(".brief-goal-completed")).toBeTruthy();
  await click("Sharpen the product story");
  expect(
    host.querySelector(".brief-goal-path")?.getAttribute("data-goal-id"),
  ).toBe("fixture-story");
});
test("next action opens exactly the shared Today work and approval", async () => {
  await render();
  await click("Review follow-up");
  expect(shell.route).toEqual({
    room: "needs-you",
    selection: {
      workItemId: FOLLOW_UP.decision.workItemId!,
      approvalId: FOLLOW_UP.decision.approval!.approvalId,
    },
  });
});
test("score-only and unknown goals never invent measured counts", async () => {
  await scenario("score-only");
  const card = host.querySelector(".brief-goal-item")!;
  expect(card.querySelector(".brief-goal-value")?.textContent).toMatch(/^Score .*60%$/);
  expect(card.textContent).not.toContain("/ 10");
  expect(card.querySelector("details")).toBeNull();
  await scenario("unknown");
  expect(openRow().textContent).toContain("Not measured");
  expect(openRow().querySelector(".brief-goal-line")).toBeNull();
});
test("decreasing targets retain units, baseline, source and canonical progress", async () => {
  await scenario("decreasing");
  expect(openRow().textContent).toContain("400, target 100");
  expect(host.textContent).toContain("milliseconds");
  expect(host.textContent).toContain("User reported");
  expect(host.textContent).toContain("1,000");
});
test("filter changes expose real paused and failed statuses without an archive", async () => {
  await render();
  for (const status of ["paused", "failed", "draft", "killed"] as const) {
    await React.act(async () => f.controller.setFilter(status));
    expect(
      host.querySelector(".brief-goal-path")?.getAttribute("data-goal-id"),
    ).toBe(`fixture-${status}`);
  }
});
test("selecting under All non-completed preserves the list through route synchronization", async () => {
  await render();
  await React.act(async () => f.controller.setFilter("all"));
  for (const title of [
    "Sharpen the product story",
    "Finish the autumn launch",
  ]) {
    await click(title);
    expect(f.controller.snapshot().filter).toBe("all");
    expect(host.querySelector("select")?.value).toBe("all");
    expect(
      host.querySelectorAll('[aria-label="Current goals"] .brief-goal-selector'),
    ).toHaveLength(7);
    expect(shell.route.selection.goalId).toBe(
      f.controller.snapshot().selectedId!,
    );
  }
});
test("route-driven return restores Active and its retained filter with or without a room remount", async () => {
  for (const remount of [false, true]) {
    shell = { ...shell, route: { room: "goals", selection: {} } };
    const draw = () =>
      render(binding(), remount ? shell.route.room : undefined);
    await draw();
    await React.act(async () => {
      f.controller.setFilter("all");
      f.controller.select("fixture-paused");
    });
    const activeRoute = shell.route;
    shell = { ...shell, route: { room: "completed-goals", selection: {} } };
    await draw();
    expect(f.controller.snapshot().tab).toBe("completed");
    shell = { ...shell, route: activeRoute };
    await draw();
    expect(f.controller.snapshot().tab).toBe("active");
    expect(f.controller.snapshot().filter).toBe("all");
    expect(
      host.querySelector(".brief-goal-path")?.getAttribute("data-goal-id"),
    ).toBe("fixture-paused");
  }
});
test("child status remains explicit beside a descriptive caption in both chat states", async () => {
  await scenario("mixed-status");
  for (const chatOpen of [false, true]) {
    shell = { ...shell, chatOpen };
    await render();
    for (const [index, label] of [
      "Paused",
      "Failed",
      "Completed",
    ].entries()) {
      const stage = host.querySelectorAll(".brief-goal-stage")[index]!;
      expect(stage.querySelector(".brief-goal-stage-status")?.textContent).toBe(
        label,
      );
      expect(
        stage.querySelector(".brief-goal-stage-caption")?.textContent,
      ).toBeTruthy();
      expect(stage.querySelector(".brief-goal-line")).toBeTruthy();
    }
  }
});
test("refresh changes only the existing value nodes, without replacing unrelated stages", async () => {
  await render();
  const unchanged = host.querySelector(".brief-goal-stage")!;
  const main = openRow();
  await React.act(async () => {
    f.update();
    await f.controller.refresh();
  });
  expect(host.querySelector(".brief-goal-stage")).toBe(unchanged);
  expect(openRow()).toBe(main);
  expect(main.textContent).toContain("7 / 10");
});
test("stale evidence leaves the path readable but blocks next-step navigation", async () => {
  await scenario("stale");
  expect(button("Review follow-up").disabled).toBe(true);
  expect(host.textContent).toContain("Connection interrupted");
  expect(host.querySelectorAll(".brief-goal-stage")).toHaveLength(3);
});
test("source, scope and capability mismatches fail closed", async () => {
  await render({ ...binding(), scopeId: "different" });
  expect(host.querySelector(".brief-goal-item")).toBeNull();
  shell = { ...shell, mode: "live" };
  await render();
  expect(host.textContent).toContain("unavailable");
});
test("direct completed route selects the canonical goal and keeps long facts readable", async () => {
  shell = {
    ...shell,
    route: {
      room: "completed-goals",
      selection: { goalId: "fixture-onboarding" },
    },
  };
  await render();
  expect(
    host.querySelector('.brief-goal-item[data-goal-id="fixture-onboarding"]')
      ?.textContent,
  ).toContain("Follow up after every call");
  expect(
    host.querySelector(".brief-goal-path")?.getAttribute("data-goal-id"),
  ).toBe("fixture-onboarding");
  expect(host.querySelector(".brief-goals-finished h2")?.textContent).toBe(
    "Completed · 2",
  );
});
test("completed visits remain settled and show real milestones", async () => {
  await render();
  const finished = [
    ...host.querySelectorAll(".brief-goals-finished .brief-goal-selector"),
  ].map((row) => row.getAttribute("aria-label")!);
  expect(finished).toHaveLength(2);
  for (let i = 0; i < 3; i++) {
    let milestones = 0;
    for (const title of finished) {
      await click(title);
      milestones += host.querySelectorAll(
        '.brief-goal-milestones [data-complete="true"]',
      ).length;
    }
    expect(milestones).toBe(7);
    expect(
      animated.filter((node) => node.closest(".brief-goals-finished")),
    ).toHaveLength(0);
    await click("Sharpen the product story");
  }
});
test("the open goal folds away and opens again from its own row", async () => {
  await render();
  await click("Sharpen the product story");
  await click("Sharpen the product story");
  expect(host.querySelector(".brief-goal-path")).toBeNull();
  expect(button("Sharpen the product story").getAttribute("aria-expanded")).toBe("false");
  await click("Sharpen the product story");
  expect(host.querySelector(".brief-goal-path")?.getAttribute("data-goal-id")).toBe("fixture-story");
});
test("a value change animates only the changed glyph, never the entire goal path", async () => {
  await render();
  animated = [];
  await React.act(async () => {
    f.update();
    await f.controller.refresh();
  });
  expect(animated.length).toBe(1);
  expect(animated[0]?.hasAttribute("data-value-glyph")).toBe(true);
});
