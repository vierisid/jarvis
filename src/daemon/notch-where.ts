/**
 * Where on the screen an approval would land, for the sheet that asks for it.
 *
 * A click, a typed text or a key press is approved by what it lands on: the
 * Send button, the window in front. The request itself says "element 12", or
 * "x 640, y 300", or nothing at all, and the product cannot tell a click that
 * pays from one that scrolls. So the machine is asked what is there now, and
 * the answer goes on the paper of the sheet.
 *
 * That answer is text from the screen. It is shown to the person as it is.
 * It is never given to a model: a window can be called anything.
 */
import type { ApprovalRequest } from '../authority/approval.ts';
import type { ActionCategory } from '../roles/authority.ts';
import { uiEffectHints } from '../authority/ui-intent.ts';
import { pointerRequest } from '../actions/tools/desktop.ts';
import { pressesFocusedControl } from '../authority/owner-word.ts';
import type { NotchApprovalWhere } from '../notch/approvals.ts';

/** The tools that act on whatever is on the screen at that moment. */
export const NOTCH_WHERE_TOOLS: ReadonlySet<string> = new Set(['desktop_click', 'desktop_type', 'desktop_press_keys', 'desktop_pointer']);

export interface NotchWhereDeps {
  /**
   * Whether the screen may be read at all. With screen awareness off Jarvis
   * reads no window and no control, on any path, and this is one.
   */
  allowed(): boolean;
  /** The machine a call with this `target` argument would go to, or null. */
  target(explicit: unknown, tool: string): string | null;
  /** Whether a model was shown that machine's screen recently enough to have read a place off it. */
  seen(target: string): boolean;
  /**
   * Whether that machine's desktop app can say what is at a place at all,
   * also which control has the keyboard's focus (`focused`). Only the Windows
   * one can; on a Mac and on Linux `describe_target` answers with nothing,
   * every time, so its silence there says nothing.
   */
  says(target: string): boolean;
  /** Asks that machine what is at a place. It only reads. */
  ask(target: string, params: Record<string, unknown>): Promise<unknown>;
}

/**
 * Text from the screen for one line: one run of spaces, a length, and no
 * double quotes of any kind. The line puts names in double quotes, and a
 * button called `OK" in "Windows Security` must not be able to close its own
 * and open another.
 */
const text = (value: unknown, most: number): string =>
  typeof value === 'string'
    ? [...value.replace(/["\u201c\u201d\u201e\u201f\u00ab\u00bb\uff02]/g, "'").replace(/\s+/g, ' ').trim()].slice(0, most).join('')
    : '';

/**
 * What the machine said, as one line: 'Button "Send" in "Inbox - Outlook"
 * (olk)'. `front` is for an action that goes to the window in front rather
 * than to something named. Null when the machine said nothing usable.
 */
export function notchPlaceSentence(reply: unknown, front: boolean): string | null {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return null;
  const said = reply as Record<string, unknown>;
  const title = text(said.window_title, 80);
  const program = text(said.process_name, 40);
  const role = text(said.element_role, 30);
  const name = text(said.element_name, 80);
  if (said.own === true) return 'one of my own windows';
  const window = title ? `"${title}"${program ? ` (${program})` : ''}` : '';
  const element = name ? `${role || 'Element'} "${name}"` : role && role !== 'Unknown' ? `${role} with no name` : '';
  if (element && window) return `${element} in ${window}`;
  if (element && program) return `${element} in a window of ${program}`;
  if (element) return element;
  if (window) return front ? `the window in front, ${window}` : `the window ${window}`;
  // A window with no title: its program is all there is to call it by.
  if (program) return front ? `the window in front (${program})` : `a window of ${program}`;
  return null;
}

/**
 * Whether a click on what the machine named reads as a payment: the product's
 * own reading of a control's label (`uiEffectHints`, the one `ui_act` is
 * judged by), applied to the name the screen gave. No model is asked.
 */
export function notchPlacePays(reply: unknown): boolean {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return false;
  const said = reply as Record<string, unknown>;
  const name = typeof said.element_name === 'string' ? said.element_name : '';
  const title = typeof said.window_title === 'string' ? said.window_title : '';
  return name !== '' && uiEffectHints('click', name, title).includes('make_payment');
}

/** The actions that press what is there, as against looking at it, scrolling it or moving it. */
const PRESSES = new Set(['click', 'double_click', 'invoke', 'select', 'toggle']);

/**
 * What a raw press would land on, read as the product reads a control's label:
 * the categories a click on that name means (`delete_data`, `make_payment`,
 * a send, a settings change), or none. For the owner's word
 * (authority/owner-word.ts), which lets a click go ahead unasked unless it is
 * a delete or a payment and so has to know before the click, not on a sheet.
 *
 * Four answers, and they are kept apart:
 *
 *   - a list (often empty): the machine looked. A thing with no name, of a
 *     kind it could tell (a Pane, in a game or a canvas), reads as nothing.
 *   - `'blind'`: nothing can be asked at all, by its making: screen
 *     awareness is off, there is no machine to ask, or its desktop app cannot
 *     say what is at a place (`says`). The owner's word lets such a click go
 *     ahead in a turn that has read nothing, as a step in a turn they
 *     started, and asks about it in a turn that has read outside content
 *     (the owner's decision of 26 November 2026, authority/owner-word.ts).
 *   - null: it can look, tried, and was told nothing about the thing at the
 *     place (an element it no longer knows, a read that broke; the window
 *     round it may still be named). That is not
 *     "nothing is there";
 *   - a throw: the asking failed (no answer in time, a desktop app too old to
 *     know the question).
 *
 * On null or a throw the owner's word asks once more, and then asks the owner.
 *
 * A call that presses nothing, or that will be refused before it runs (no
 * place can be worked out, a click that names no element), reads as nothing.
 */
export async function notchPressReads(toolName: string, args: Record<string, unknown>, deps: NotchWhereDeps): Promise<ActionCategory[] | 'blind' | null> {
  // Typed text given an element clicks that element first, on every desktop app.
  const typesAt = toolName === 'desktop_type' && typeof args.element_id === 'number';
  // Space or Enter on their own press the control that has the keyboard's focus (owner, 10 Dec 2026, R7-2).
  const focused = pressesFocusedControl(toolName, args);
  if (toolName !== 'desktop_click' && toolName !== 'desktop_pointer' && !typesAt && !focused) return [];
  const action = typesAt || focused ? 'click' : typeof args.action === 'string' && args.action ? args.action : 'click';
  // A drag presses where it lets go: what is there takes what is dropped (a bin, a compose window). Focus stays unasked.
  const drag = toolName === 'desktop_pointer' && action === 'drag';
  if (!PRESSES.has(action) && !drag) return [];
  // Cannot look by its making: not a failure, and its own answer.
  if (!deps.allowed()) return 'blind';
  const target = deps.target(args.target, toolName);
  if (!target || !deps.says(target)) return 'blind';
  let params: Record<string, unknown>;
  if (toolName === 'desktop_pointer') {
    const place = pointerRequest(args, deps.seen(target));
    if (typeof place === 'string') return [];
    params = drag ? { fx: place.to_fx, fy: place.to_fy } : { fx: place.fx, fy: place.fy };
  } else if (focused) {
    params = { focused: true };
  } else if (typeof args.element_id === 'number') {
    params = { element_id: args.element_id };
  } else {
    return [];
  }
  const reply = await deps.ask(target, params);
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return null;
  const said = reply as Record<string, unknown>;
  const word = (key: string): string => (typeof said[key] === 'string' ? (said[key] as string) : '');
  const name = word('element_name');
  const title = word('window_title');
  if (name) return uiEffectHints('click', name, title);
  // No name. It looked if it could say what kind of thing is there (every
  // element it reads has a kind), or that the window is one of its own. A
  // window's title alone is not that: the window is found by another call
  // than the element, and is named also when the element could not be read.
  return word('element_role') || said.own === true ? [] : null;
}

/**
 * Which window a key press or typed text goes to, for the owner's word
 * (authority/owner-word.ts): its program and title. The window of the
 * element when the call names one, else the window in front. The same
 * answers as `notchPressReads`: `'blind'` where nothing can be asked by its
 * making, null where it asked and was told nothing; a throw where the asking
 * failed.
 */
export async function notchFrontReads(toolName: string, args: Record<string, unknown>, deps: NotchWhereDeps): Promise<{ program: string; title: string } | 'blind' | null> {
  if (!deps.allowed()) return 'blind';
  const target = deps.target(args.target, toolName);
  if (!target || !deps.says(target)) return 'blind';
  const reply = await deps.ask(target, typeof args.element_id === 'number' ? { element_id: args.element_id } : {});
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return null;
  const said = reply as Record<string, unknown>;
  const program = typeof said.process_name === 'string' ? said.process_name : '';
  const title = typeof said.window_title === 'string' ? said.window_title : '';
  if (said.own === true) return { program: 'jarvis', title: '' };
  return program || title ? { program, title } : null;
}

/** The place an approval would land on, or null when it acts on nothing on a screen or the machine cannot say. */
export async function notchApprovalWhere(request: Pick<ApprovalRequest, 'tool_name' | 'tool_arguments'>, deps: NotchWhereDeps): Promise<NotchApprovalWhere | null> {
  if (!NOTCH_WHERE_TOOLS.has(request.tool_name) || !deps.allowed()) return null;
  let args: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(request.tool_arguments);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    args = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const target = deps.target(args.target, request.tool_name);
  if (!target) return null;

  let params: Record<string, unknown> = {};
  let front = true;
  if (request.tool_name === 'desktop_pointer') {
    const place = pointerRequest(args, deps.seen(target));
    // No place can be worked out: the call itself will be refused when it runs.
    if (typeof place === 'string') return null;
    params = { fx: place.fx, fy: place.fy };
    front = false;
  } else if (typeof args.element_id === 'number') {
    params = { element_id: args.element_id };
    front = false;
  } else if (request.tool_name === 'desktop_click') {
    // A click with no element names nothing.
    return null;
  }
  const reply = await deps.ask(target, params);
  const action = typeof args.action === 'string' && args.action ? args.action : 'click';
  const presses = (request.tool_name === 'desktop_click' || request.tool_name === 'desktop_pointer') && PRESSES.has(action);
  return { place: notchPlaceSentence(reply, front), pays: presses && notchPlacePays(reply) };
}
