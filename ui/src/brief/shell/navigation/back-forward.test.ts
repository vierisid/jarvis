import { expect, test } from "bun:test";
import { PlaceHistory, type Place } from "./BackForward";

const agent = (agentId: string): Place => ({ key: `agent:${agentId}`, route: { room: "today", selection: {} } as Place["route"], agentId });
const page = (room: string): Place => ({ key: room, route: { room, selection: {} } as Place["route"], agentId: null });
/** Steps the way the buttons do: aim, then arrive. */
const go = (history: PlaceHistory, step: -1 | 1) => { const place = history.aim(step); if (place) history.visit(place); return place?.key; };

test("back and forward retrace agents and pages in order", () => {
  const history = new PlaceHistory();
  expect([history.back, history.forward]).toEqual([false, false]);
  history.visit(agent("pillow")); history.visit(agent("tony")); history.visit(page("memory"));
  expect(go(history, -1)).toBe("agent:tony"); expect([history.back, history.forward]).toEqual([true, true]);
  expect(go(history, -1)).toBe("agent:pillow"); expect(history.back).toBe(false);
  expect(go(history, -1)).toBeUndefined();
  expect(go(history, 1)).toBe("agent:tony"); expect(go(history, 1)).toBe("memory"); expect(history.forward).toBe(false);
});

test("staying put adds nothing, and somewhere new drops what was ahead", () => {
  const history = new PlaceHistory();
  history.visit(agent("pillow")); expect(history.visit(agent("pillow"))).toBe(false); expect(history.back).toBe(false);
  history.visit(page("memory")); go(history, -1); history.visit(page("goals"));
  expect(history.forward).toBe(false); expect(go(history, -1)).toBe("agent:pillow");
});

test("the browser's own back moves the position instead of adding a place", () => {
  const history = new PlaceHistory();
  history.visit(agent("pillow")); history.visit(page("memory")); history.visit(page("goals"));
  history.visit(page("memory"), true); expect([history.back, history.forward]).toEqual([true, true]);
  expect(go(history, 1)).toBe("goals");
});

test("an agent that was let go is skipped from then on", () => {
  const history = new PlaceHistory();
  history.visit(agent("pillow")); history.visit(agent("tony")); history.visit(page("goals"));
  expect(history.aim(-1)?.key).toBe("agent:tony"); history.drop();
  expect(go(history, -1)).toBe("agent:pillow"); expect(go(history, 1)).toBe("goals");
});
