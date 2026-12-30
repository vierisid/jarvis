import { expect, test } from "bun:test";
import { PlaceHistory, type Place } from "./BackForward";

const page = (room: string): Place => ({ key: room, route: { room, selection: {} } as Place["route"] });
/** An open workflow: the same page as another workflow's, but its own place. */
const flow = (flowId: string): Place => ({ key: `flow:${flowId}`, route: { room: "workflow", selection: { flowId } } as Place["route"] });
/** Steps the way the buttons do: aim, then arrive. */
const go = (history: PlaceHistory, step: -1 | 1) => { const place = history.aim(step); if (place) history.visit(place); return place?.key; };

test("back and forward retrace pages and open workflows in order", () => {
  const history = new PlaceHistory();
  expect([history.back, history.forward]).toEqual([false, false]);
  history.visit(page("today")); history.visit(flow("tony")); history.visit(page("memory"));
  expect(go(history, -1)).toBe("flow:tony"); expect([history.back, history.forward]).toEqual([true, true]);
  expect(go(history, -1)).toBe("today"); expect(history.back).toBe(false);
  expect(go(history, -1)).toBeUndefined();
  expect(go(history, 1)).toBe("flow:tony"); expect(go(history, 1)).toBe("memory"); expect(history.forward).toBe(false);
});

test("staying put adds nothing, and somewhere new drops what was ahead", () => {
  const history = new PlaceHistory();
  history.visit(page("today")); expect(history.visit(page("today"))).toBe(false); expect(history.back).toBe(false);
  history.visit(page("memory")); go(history, -1); history.visit(page("goals"));
  expect(history.forward).toBe(false); expect(go(history, -1)).toBe("today");
});

test("the browser's own back moves the position instead of adding a place", () => {
  const history = new PlaceHistory();
  history.visit(page("today")); history.visit(page("memory")); history.visit(page("goals"));
  history.visit(page("memory"), true); expect([history.back, history.forward]).toEqual([true, true]);
  expect(go(history, 1)).toBe("goals");
});

test("a place that is gone is skipped from then on", () => {
  const history = new PlaceHistory();
  history.visit(page("today")); history.visit(flow("tony")); history.visit(page("goals"));
  expect(history.aim(-1)?.key).toBe("flow:tony"); history.drop();
  expect(go(history, -1)).toBe("today"); expect(go(history, 1)).toBe("goals");
});
