/**
 * The pebble's one-shot voice fast paths: deciding, from the transcript
 * alone, whether a turn is a command the daemon can carry out without the
 * model (#926).
 *
 * These run in `runResponseCycleTurn` BEFORE the model. A match here skips the
 * model entirely, so a pattern that is too loose does not merely route a turn
 * badly: it answers on the user's behalf. Two ways that went wrong:
 *
 *   - a WRONG ACTION. "change the background to blue" matched the background
 *     trigger and spawned a specialist on the task "to blue"; "turn off the
 *     voice memo app" turned JARVIS speech off;
 *   - a CANNED REFUSAL. "close that window" with no background agents running
 *     answered "There are no background agents running."; "open the settings
 *     page" with no panel open answered "There's no panel open to navigate
 *     inside." instead of opening Settings. To the user both read as "it
 *     cannot do that", and the model never saw the turn.
 *
 * ONE RULE, applied to every plan here: a fast path claims a turn only when
 * it is sure what the turn means. It is sure when the utterance names the
 * object of the command (a background agent, text-to-speech, a room by name),
 * or when the thing it would act on exists (an open panel, a running agent of
 * that colour). Otherwise the plan is `null` and the model gets the turn. A
 * spoken refusal is allowed only once the intent is certain, because then it
 * is the honest answer to what the user asked.
 *
 * NO IMPORTS beyond room-tabs.ts and room-action-results.ts, both
 * import-free. The room table lives here so the planners and the daemon
 * resolve the same names; the daemon passes in what is live (open panels,
 * running agents), so every decision can be tested without standing the
 * daemon up. The closures in `src/daemon/index.ts` only carry the plan out.
 */

import { ROOM_TABS, roomTabs, type RoomTab, type TabbedRoom } from './room-tabs.ts';
import type { RoomActionOutcome } from './room-action-results.ts';
import { AgentLifecycleRefusal } from '../agents/lifecycle-gate.ts';
import { TaskHaltedError } from '../agents/task-manager.ts';
import { AGENT_TASK_MAX_CHARS, HttpError } from '../actions/tools/agents.ts';

/**
 * Words that may come before a command without making it part of a sentence:
 * a greeting, the wake word, "please", "can you". A command that changes
 * state has to OPEN the utterance after these, so "I don't use groq for
 * transcription" or "I never turn off text to speech" is not one. The
 * product's name is taken as well as the wake word: the dashboard tells a
 * person to say "Pillow, in the background..." (AgentStripRoom).
 */
const LEAD_IN = '^\\s*(?:(?:hey|hi|ok(?:ay)?|so|and|now|please|jarvis|pillow|can you|could you)[,.!]?\\s+)*';

// ---------------------------------------------------------------------------
// Settings: text-to-speech on/off, transcription provider
// ---------------------------------------------------------------------------

export type SttTarget = 'openai' | 'groq' | 'sarvam' | 'local' | 'usejarvis';

export type SettingsIntent =
  | { kind: 'tts'; enabled: boolean }
  | { kind: 'stt'; target: SttTarget };

/**
 * What the TTS toggle may be aimed at. Each names speech OUTPUT explicitly.
 * A bare "voice" or "speech" counts only as the last word ("turn off the
 * voice"): followed by anything it is usually something else, and "turn off
 * the voice memo app" used to silence JARVIS.
 */
const TTS_OBJECT =
  '(?:text[- ]to[- ]speech|tts(?: responses?)?|voice (?:output|responses?|replies)|speech output|spoken (?:responses?|replies)' +
  '|(?:voice|speech)(?=\\s*(?:,?\\s*please)?\\s*[.!]?\\s*$))';

export function parseSettingsIntent(text: string): SettingsIntent | null {
  const t = text.toLowerCase();
  const ttsOff = new RegExp(`${LEAD_IN}(turn off|disable|switch off|deactivate)\\s+(?:the\\s+)?${TTS_OBJECT}\\b`).test(t);
  const ttsOn = new RegExp(`${LEAD_IN}(turn on|enable|switch on|activate|reactivate)\\s+(?:the\\s+)?${TTS_OBJECT}\\b`).test(t);
  if (ttsOff) return { kind: 'tts', enabled: false };
  if (ttsOn) return { kind: 'tts', enabled: true };

  const sttMatch =
    new RegExp(`${LEAD_IN}(switch|change)\\s+(?:the\\s+)?(stt|speech[- ]to[- ]text|transcription|speech recognition|listening)\\s+(?:to|provider to)\\s+(openai|whisper|groq|sarvam|local|usejarvis|use jarvis|jarvis)\\b`).exec(t) ||
    new RegExp(`${LEAD_IN}use\\s+(openai|whisper|groq|sarvam|local|usejarvis|use jarvis|jarvis)\\s+(?:for\\s+(?:stt|speech[- ]to[- ]text|transcription|speech recognition|listening|hearing))\\b`).exec(t);
  if (!sttMatch) return null;
  // 'whisper' -> openai; 'jarvis' / 'use jarvis' (how STT typically
  // transcribes the brand name) -> the hosted usejarvis provider.
  const canonical = (name: string): SttTarget =>
    (name === 'whisper' ? 'openai' : name === 'use jarvis' || name === 'jarvis' ? 'usejarvis' : name) as SttTarget;
  let target = canonical(sttMatch[2]!);
  // The first capture group depends on which alternative matched.
  const candidate = (sttMatch[3] || sttMatch[1]) as string;
  if (candidate && /^(openai|whisper|groq|sarvam|local|usejarvis|use jarvis|jarvis)$/.test(candidate)) {
    target = canonical(candidate);
  }
  return { kind: 'stt', target };
}

// ---------------------------------------------------------------------------
// Rooms: the panels voice can open, and the names they answer to
// ---------------------------------------------------------------------------

export type RoomMeta = { aliases: string[]; title: string; w: number; h: number; alwaysOnTop?: boolean };

export const PEBBLE_ROOMS: Record<string, RoomMeta> = {
  settings:    { aliases: ['settings', 'preferences'],                title: 'Settings',    w: 560, h: 600 },
  workflows:   { aliases: ['workflows', 'workflow', 'flows'],         title: 'Workflows',   w: 900, h: 600 },
  memory:      { aliases: ['memory', 'vault', 'knowledge'],           title: 'Memory',      w: 480, h: 700 },
  tools:       { aliases: ['tools', 'tool catalog', 'tool catalogue'],title: 'Tools',       w: 560, h: 600 },
  agents:      { aliases: ['agents', 'agent monitor'],                title: 'Agents',      w: 600, h: 600 },
  agent_strip: { aliases: ['agent strip', 'agents strip', 'agent panel', 'agent dock', 'background agents'], title: 'Agent Strip', w: 290, h: 440, alwaysOnTop: true },
  authority:   { aliases: ['authority', 'approvals', 'permissions'],  title: 'Authority',   w: 480, h: 600 },
  logs:        { aliases: ['logs', 'log stream', 'log'],              title: 'Logs',        w: 800, h: 500 },
  calendar:    { aliases: ['calendar', 'schedule'],                   title: 'Calendar',    w: 720, h: 600 },
  goals:       { aliases: ['goals', 'okrs', 'goal'],                  title: 'Goals',       w: 600, h: 600 },
  tasks:       { aliases: ['tasks', 'todos', 'task list', 'task'],    title: 'Tasks',       w: 500, h: 600 },
  content:     { aliases: ['content', 'content pipeline', 'notes'],   title: 'Content',     w: 800, h: 600 },
  workspaces:  { aliases: ['workspaces', 'workspace', 'sites'],       title: 'Workspaces',  w: 800, h: 600 },
  usage:       { aliases: ['token usage', 'usage room'],              title: 'Usage',       w: 800, h: 600 },
};

/**
 * The room `key` names, or null. Keys come from the realtime model's tool
 * arguments and the palette's POST body, and PEBBLE_ROOMS is a plain object:
 * indexing it with "constructor" or "__proto__" finds what every object
 * inherits (#975). Only the table's own keys are rooms, and only as strings:
 * the palette's JSON body can carry ["settings"], which Object.hasOwn would
 * coerce to a room while the panel got tracked under the array.
 */
export function pebbleRoom(key: unknown): RoomMeta | null {
  return typeof key === 'string' && Object.hasOwn(PEBBLE_ROOMS, key) ? PEBBLE_ROOMS[key]! : null;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Aliases longest first, so "tool catalog" wins over "tools". */
const ORDERED_ALIASES: { alias: string; key: string; re: RegExp }[] = Object.entries(PEBBLE_ROOMS)
  .flatMap(([key, meta]) => meta.aliases.map((alias) => ({ alias, key, re: new RegExp(`\\b${escapeRe(alias)}\\b`) })))
  .sort((a, b) => b.alias.length - a.alias.length);

/** The room whose alias appears anywhere in `text` (longest alias first); null for none. */
export function findRoomKey(text: string): string | null {
  for (const { key, re } of ORDERED_ALIASES) if (re.test(text)) return key;
  return null;
}

/** The room this phrase IS, exactly ("agent strip"); null for anything else. */
export function exactRoomKey(phrase: string): string | null {
  const p = phrase.toLowerCase().trim();
  return ORDERED_ALIASES.find((a) => a.alias === p)?.key ?? null;
}

// ---------------------------------------------------------------------------
// Panels: shared lookups
// ---------------------------------------------------------------------------

export type PanelRef = { id: string; key: string; title: string };

export type PanelLookups = {
  /** The open panel a hint names, or the most recent one when there is no hint. */
  findPanel: (hint?: string) => PanelRef | null;
  /** Every open panel, most recent first. */
  openPanels: () => PanelRef[];
  /**
   * The display title of the room this phrase IS ("workflows", "agent strip"),
   * open or not; null when it is anything else. Exact, not a search: "chrome
   * settings" and "settings to default" are not the Settings room.
   */
  roomTitle: (phrase: string) => string | null;
};

export type SayPlan = { kind: 'say'; text: string };

/**
 * A spoken room phrase reduced to what `roomTitle` compares: "the workflows
 * window" -> "workflows". Pronouns come back as undefined.
 */
function cleanRoomPhrase(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let p = raw.toLowerCase().trim().replace(/[\s,]*(?:please)?[\s.!?]*$/, '');
  p = p.replace(/^(?:the|my)\s+/, '').replace(/\s+(?:window|panel|page|view)$/, '').trim();
  if (!p || /^(?:it|that|this|window|panel)$/.test(p)) return undefined;
  return p;
}

/** "The Workflows window isn't open." when the phrase is a room; null otherwise. */
function missingRoom(room: string | undefined, lookups: PanelLookups): SayPlan | null {
  const title = room ? lookups.roomTitle(room) : null;
  return title ? { kind: 'say', text: `The ${title} window isn't open.` } : null;
}

// ---------------------------------------------------------------------------
// In-panel navigation: "switch to the editor tab"
// ---------------------------------------------------------------------------

/**
 * What each room's tabs are called aloud, built from ROOM_TABS so a spoken
 * tab can only ever name one the room's `switch_tab` handler accepts (#933).
 * Every tab answers to its own name; the extras are the tab labels people
 * read off the screen ("Command Center", "Agent Builder"). The table used to
 * be one flat list of `editor`, `list`, `logs`, `tts` and others that no room
 * had, so a switch to them was announced and nothing moved.
 *
 * Match is STRICT -- a phrase that is not here falls through to the model.
 * Without that, "open Gmail on a new Chrome tab window" parsed as a tab
 * switch to "gmail_on_a_new_chrome".
 */
const TAB_LABELS: { [R in TabbedRoom]?: Record<string, RoomTab<R>> } = {
  agents: { 'command center': 'command', 'agent builder': 'builder' },
};

export const SPOKEN_TABS: { [R in TabbedRoom]: Readonly<Record<string, RoomTab<R>>> } = Object.fromEntries(
  (Object.keys(ROOM_TABS) as TabbedRoom[]).map((room) => [
    room,
    {
      ...Object.fromEntries(ROOM_TABS[room].map((tab) => [tab, tab])),
      ...TAB_LABELS[room],
    },
  ]),
) as { [R in TabbedRoom]: Record<string, RoomTab<R>> };

/** The tab of `room` this phrase names, or null when the room has no such tab. */
export function spokenTab(room: string, phrase: string): string | null {
  if (!Object.prototype.hasOwnProperty.call(SPOKEN_TABS, room)) return null;
  const table = SPOKEN_TABS[room as TabbedRoom] as Readonly<Record<string, string>>;
  return Object.prototype.hasOwnProperty.call(table, phrase) ? table[phrase]! : null;
}

/** Whether some room has a tab this phrase names. */
function isSpokenTabAnywhere(phrase: string): boolean {
  return Object.keys(SPOKEN_TABS).some((room) => spokenTab(room, phrase) !== null);
}

export type InPanelPlan =
  | { kind: 'switch_tab'; target: PanelRef; tab: string; tabRaw: string; roomHint?: string }
  | SayPlan;

export function planInPanelAction(text: string, lookups: PanelLookups): InPanelPlan | null {
  const t = text.toLowerCase();
  // Imperative only: "show me where the editor tab is" is a question for the
  // model (with pointer guidance), not a tab switch.
  if (/\b(where|how|when|which|why|what)\b.*\b(tab|view|section)\b/i.test(t)) return null;
  // The room hint ("... in the workflows window") is captured to the end and
  // must then be a room. It was a lazy capture with nothing after it, so it
  // only ever held one letter ("w") unless a "panel" or "page" suffix followed.
  const re = /\b(?:switch to|go to|jump to|open|click on|select)\s+(?:the\s+)?([a-z][a-z0-9 \-_]{0,30}?)\s+(?:tab|view|section|page)\b(?:\s+(?:in|of)\s+(?:the\s+)?([a-z][a-z ]{0,40}))?/i;
  const m = re.exec(t);
  if (!m) return null;

  const tabRaw = (m[1] || '').trim();
  const roomHint = cleanRoomPhrase(m[2]);
  if (!tabRaw) return null;
  // A room hint must be a room. "in the morning" and "in chrome settings" are not.
  if (m[2] && (!roomHint || !lookups.roomTitle(roomHint))) return null;

  // Decide it is a JARVIS tab command at all BEFORE looking for a panel, so
  // a sentence that is not one never gets a panel-shaped refusal. A real
  // browser/window/app in the sentence makes "tab" almost certainly the
  // browser-tab sense, not a JARVIS panel sub-tab. The room hint is left out
  // of that test, having just been checked to be a room.
  const outsideHint = m[2] ? t.slice(0, m.index + m[0].length - m[2].length) + t.slice(m.index + m[0].length) : t;
  if (/\b(chrome|firefox|edge|safari|browser|gmail|google|mail|youtube|github|window)\b/i.test(outsideHint)) return null;

  if (roomHint) {
    // A room named outright: that panel, and its tabs only.
    const target = lookups.findPanel(roomHint);
    if (!target) return isSpokenTabAnywhere(tabRaw) ? missingRoom(roomHint, lookups) : null;
    const tab = spokenTab(target.key, tabRaw);
    if (tab) return { kind: 'switch_tab', target, tab, tabRaw, roomHint };
    // Only a phrase that is some room's tab is certainly a tab. "the telegram
    // section of settings" or "the failed runs section of workflows" is a
    // place inside a room, and the model can say where it is.
    if (!isSpokenTabAnywhere(tabRaw)) return null;
    // The room and the tab are both certain and the room lacks it: that is
    // the answer. Workflows, Logs and the rest have no tabs at all.
    return {
      kind: 'say',
      text: roomTabs(target.key)
        ? `${target.title} doesn't have a ${tabRaw} tab.`
        : `${target.title} doesn't have tabs I can switch.`,
    };
  }

  // No room named: the most recent open panel that has this tab. Only open
  // panels are candidates, so nothing here opens a room or names one that is
  // not open.
  const target = lookups.openPanels().find((p) => spokenTab(p.key, tabRaw) !== null);
  if (target) return { kind: 'switch_tab', target, tab: spokenTab(target.key, tabRaw)!, tabRaw };
  // Nothing open has it. "open the settings page" is the room, and the room
  // opener (or the model) takes it; anything else goes to the model too.
  return null;
}

/**
 * What to say once the room has answered (#933). Only an accepted switch is
 * announced as done; the daemon used to say "Switched X to Y." before any
 * room had looked at it.
 */
export function tabSwitchReply(title: string, tabRaw: string, outcome: RoomActionOutcome): string {
  switch (outcome) {
    case 'accepted':
      return `Switched ${title} to ${tabRaw}.`;
    case 'rejected':
      return `${title} didn't switch to ${tabRaw}.`;
    // No room holds a tab switch for approval (#1016) or answers one late
    // (#1015), but an answer that says so is still not a switch.
    case 'pending':
    case 'started':
      return `I asked ${title} to switch to ${tabRaw}, but it didn't say it had.`;
    case 'no_answer':
      return `I asked ${title} to switch to ${tabRaw}, but it didn't answer.`;
    case 'unreached':
      return `I couldn't reach ${title} to switch it to ${tabRaw}.`;
    // A tab switch is never claimed, so never refused at its claim (#1158).
    case 'paused':
    case 'killed':
      return `I didn't switch ${title} to ${tabRaw}: actions are suspended while the system is ${outcome}.`;
  }
}

// ---------------------------------------------------------------------------
// Window management: expand / minimize / restore / close / focus a panel
// ---------------------------------------------------------------------------

export type WindowAction = 'maximized' | 'minimized' | 'normal' | 'close' | 'focus';

/**
 * Words that may open a bare command without making it part of a sentence.
 * Narrower than LEAD_IN: "can you expand" asks to elaborate as often as to
 * maximize.
 */
const WINDOW_LEAD_IN = '^(?:(?:hey|ok(?:ay)?|jarvis|pillow|please|now)[,.!]?\\s+)*';
/** What may close an utterance after the command itself. */
const TAIL = '[\\s,]*(?:please)?[\\s.!?]*$';
const PRONOUN = '(?:it|that|this|(?:the|this|that) (?:window|panel))';

/**
 * Match a window-management command. `roomHint` is the object after the verb,
 * cleaned ("expand the workflows window" -> "workflows"); the planner checks
 * it is a room.
 *
 * The command has to END the utterance, and a verb with no object has to BE
 * the utterance. Unanchored, these verbs claimed ordinary sentences whenever a
 * panel was open: "can you expand on that", "i need to focus", "close that
 * tab", "shut it down", "restore my settings to default".
 */
export function parseWindowAction(text: string): { action: WindowAction; roomHint?: string } | null {
  const t = text.toLowerCase().trim();

  const verb = (verbs: string, fixed: string): { roomHint?: string } | null => {
    // "<verb> <object>" at the end: a pronoun or a room phrase.
    const withObject = new RegExp(`\\b(?:${verbs})\\s+((?:the\\s+|my\\s+)?[a-z][a-z ]{0,40}?)${TAIL}`).exec(t);
    if (withObject) {
      const raw = withObject[1]!.trim();
      if (new RegExp(`^${PRONOUN}$`).test(raw)) return {};
      const hint = cleanRoomPhrase(raw);
      return hint ? { roomHint: hint } : {};
    }
    // A bare verb, or a phrase that carries its own pronoun ("put it away").
    if (new RegExp(`${WINDOW_LEAD_IN}(?:${verbs})${TAIL}`).test(t)) return {};
    if (fixed && new RegExp(`\\b(?:${fixed})${TAIL}`).test(t)) return {};
    return null;
  };

  const maxRes = verb(
    'expand|maximi[sz]e|enlarge|go full ?screen|full ?screen',
    'blow it up|make (?:it|that|the window) (?:bigger|big|larger|huge|full ?screen)',
  );
  if (maxRes) return { ...maxRes, action: 'maximized' };

  const minRes = verb(
    'minimi[sz]e|hide',
    'put it away|tuck it away|send it to (?:the )?taskbar',
  );
  if (minRes) return { ...minRes, action: 'minimized' };

  const restoreRes = verb(
    'restore|shrink|un ?maximi[sz]e|normalize',
    'reset (?:the )?(?:window|size)|normal size|make (?:it|that|the window) (?:smaller|small|normal)',
  );
  if (restoreRes) return { ...restoreRes, action: 'normal' };

  // Close (deictic -- pronoun only). "close <room>" stays in the open/close
  // room path so its alias matcher drives the selection.
  if (new RegExp(`\\b(?:close|dismiss|shut|kill|get rid of)\\s+${PRONOUN}${TAIL}|\\bthrow it away${TAIL}`).test(t)) {
    return { action: 'close' };
  }

  const focusRes = verb(
    'focus|raise|surface',
    'bring it (?:back|forward|to the front)|show me the window|where did (?:it|the window) go',
  );
  if (focusRes) return { ...focusRes, action: 'focus' };

  return null;
}

export type WindowPlan =
  | { kind: 'window'; action: WindowAction; target: PanelRef; roomHint?: string }
  | SayPlan;

export function planWindowAction(text: string, lookups: PanelLookups): WindowPlan | null {
  const parsed = parseWindowAction(text);
  if (!parsed) return null;
  const { action, roomHint } = parsed;
  // An object that is not a room is not a window command: "expand on that",
  // "restore my faith in people".
  if (roomHint && !lookups.roomTitle(roomHint)) return null;
  const target = lookups.findPanel(roomHint);
  if (target) return { kind: 'window', action, target, roomHint };
  // No panel to act on. Only a room named outright earns an answer ("can you
  // expand on that" used to get "I don't see a on window open."); "expand it"
  // with nothing open is left to the model.
  return missingRoom(roomHint, lookups);
}

// ---------------------------------------------------------------------------
// Closing background agents (sub-pebbles)
// ---------------------------------------------------------------------------

/** A background agent's overlay. `running` is its task's state: hiding the overlay does not change it. */
export type SubPebbleCand = { id: string; slot: number; color: string; agentName: string; running: boolean };

export const SUB_PEBBLE_COLORS = ['amber', 'sage', 'violet', 'mustard', 'teal', 'vermilion'] as const;

/** Says outright that the object is a background agent. */
const NAMED_AGENT = '(?:background (?:agents?|tasks?)|sub.?agents?|sub.?pebbles?)';
/** What may follow a colour or specialist name to make it an agent. */
const AGENT_NOUN = `(?:${NAMED_AGENT}|one|agent)`;
/** Words in the name slot that pick an agent by position, not by name. */
const RESERVED_HINTS = new Set([
  'this', 'that', 'the', 'a', 'an', 'background', 'all', 'every', 'sub',
  'newest', 'latest', 'last', 'recent', 'current', 'running', 'other', 'first', 'oldest', 'old',
]);

/**
 * Words that ask for the work to stop, not for the overlay to go away (#934).
 * Closing a sub-pebble only hides it; the task behind it keeps running. So
 * none of these may reach a hide: "cancel the background agent" used to hide
 * it and answer "Closed the ... background agent." while it carried on. Since
 * #963 they raise an approval card to stop it instead: never a spoken fast
 * path that stops it directly.
 */
const CANCEL_WORD =
  /\b(?:cancel\w*|kill\w*|stop(?:s|ped|ping)?|abort\w*|terminat\w*|halt\w*|quit|nuke|scrap|put an end to|for good|permanently|shut(?:ting)?\s+(?:(?:it|them)\s+)?down|end(?:s|ed|ing)?\s+(?:it|them|the\s+(?:task|agent|job|work)))\b/;

/**
 * A cancel word the user negated asks for nothing to stop: "close it, don't
 * stop it" and "close it without killing it" mean hide. Removed before the
 * test above, so they hide as asked.
 */
const NEGATED_CANCEL = new RegExp(
  `\\b(?:don'?t|do not|without|but not|never|no need to)\\s+(?:\\w+\\s+)?${CANCEL_WORD.source.replace(/^\\b/, '')}`,
  'g',
);

function asksToStop(text: string): boolean {
  return CANCEL_WORD.test(text.toLowerCase().replace(NEGATED_CANCEL, ' '));
}

/**
 * What JARVIS says once it has put up the card(s) to stop background agents
 * (#963). It must not say anything was stopped: nothing is, until the person
 * clicks the card.
 */
export function cancelCardReply(label: string, cards: number): string {
  return cards === 1
    ? `I've put up a card to stop the ${label} background agent. It keeps running until you click it.`
    : `I've put up ${cards} cards to stop the background agents. They keep running until you click them.`;
}

/** What JARVIS says when it could not even ask to stop one (#963). */
export function cancelRefusalReply(err: unknown): string {
  if (err instanceof AgentLifecycleRefusal) {
    return err.kind === 'denied'
      ? "I'm not allowed to stop background agents."
      : "Stopping a background agent needs your approval, and I can't ask for it from here.";
  }
  return "I couldn't ask to stop that background agent.";
}

/**
 * `reply` is what to say once the overlay is gone. It says "Hid", and whether
 * the task is still running, because that is all closing does. `label` and
 * `count` are not spoken; they stay for the log and the tests.
 */
export type SubPebbleClosePlan =
  | { kind: 'close_all'; count: number; reply: string }
  | { kind: 'close_one'; cand: SubPebbleCand; label: string; reply: string }
  /** Asked to STOP them (#963): raise a card per running agent, hide nothing. */
  | { kind: 'cancel'; cands: SubPebbleCand[]; label: string }
  | SayPlan;

function stillRunning(running: number, total: number): string {
  if (running === 0) return '';
  if (running === total) return total === 1 ? " It's still running." : " They're still running.";
  return ` ${running} of them ${running === 1 ? 'is' : 'are'} still running.`;
}

function hideOne(cand: SubPebbleCand, label: string): SubPebbleClosePlan {
  return { kind: 'close_one', cand, label, reply: `Hid the ${label} background agent.${stillRunning(cand.running ? 1 : 0, 1)}` };
}

/**
 * `cands` is null when the slot table is empty for this pebble, and the live
 * candidates otherwise (possibly none, when every slot's task is gone).
 */
export function planSubPebbleClose(text: string, cands: readonly SubPebbleCand[] | null): SubPebbleClosePlan | null {
  const plan = planSubPebbleTarget(text, cands);
  // Asked to stop it: hiding it would be doing something else and calling it
  // done, so it becomes a request for a card to stop it (#963). A plan that is
  // already an answer ("there's no amber one") stands.
  if (plan && plan.kind !== 'say' && asksToStop(text)) {
    if (plan.kind === 'close_one') {
      return plan.cand.running
        ? { kind: 'cancel', cands: [plan.cand], label: plan.label }
        : { kind: 'say', text: `The ${plan.label} background agent isn't running any more.` };
    }
    const running = (cands ?? []).filter((c) => c.running);
    return running.length > 0
      ? { kind: 'cancel', cands: running, label: 'background' }
      : { kind: 'say', text: 'None of the background agents is still running.' };
  }
  return plan;
}

function planSubPebbleTarget(text: string, cands: readonly SubPebbleCand[] | null): SubPebbleClosePlan | null {
  const t = text.toLowerCase().trim();
  if (!/\b(close|dismiss|kill|get rid of|cancel)\b/.test(t)) return null;

  // The object has to be a background agent: named as one, or by the colour
  // or specialist of one that is running. A bare "this"/"that" or "agents"
  // is not enough: "close that window", "cancel this order" and "close the
  // agents window" all used to land here, and with an agent running they
  // closed it. "background agents window" is the Agent Strip room, not one.
  const named = new RegExp(`\\b${NAMED_AGENT}\\b(?!\\s+(?:window|panel|strip|dock))`).test(t);
  const live = cands ?? [];

  if (named && /\b(all|every|everything)\b/.test(t) && live.length > 0) {
    const n = live.length;
    const running = live.filter((c) => c.running).length;
    return {
      kind: 'close_all',
      count: n,
      reply: `Hid ${n === 1 ? 'the background agent' : `all ${n} background agents`}.${stillRunning(running, n)}`,
    };
  }

  // "close the amber one". A colour that is running is certain; a colour
  // that is not, said with an agent noun, is answered rather than taken for
  // "the newest".
  const colour = new RegExp(`\\b(${SUB_PEBBLE_COLORS.join('|')})\\s+${AGENT_NOUN}\\b`).exec(t);
  if (colour) {
    const match = live.find((c) => c.color === colour[1]);
    if (match) return hideOne(match, colour[1]!);
    return named ? { kind: 'say', text: `There's no ${colour[1]} background agent running.` } : null;
  }

  // "close the research one" -> "Research Analyst".
  const m = new RegExp(`\\b(?:close|dismiss|kill|get rid of|cancel) (?:the )?([a-z]+)\\s+${AGENT_NOUN}\\b`).exec(t);
  if (m && m[1] && !RESERVED_HINTS.has(m[1])) {
    const hint = m[1];
    const match = live.find((c) => c.agentName.toLowerCase().includes(hint));
    if (match) return hideOne(match, match.agentName.toLowerCase());
    if (named) return { kind: 'say', text: `There's no ${hint} background agent running.` };
    return null;
  }

  if (!named) return null;
  // Asked for a background agent outright: now a refusal is the honest answer.
  if (cands === null) return { kind: 'say', text: 'There are no background agents running.' };
  if (cands.length === 0) return { kind: 'say', text: 'There are no background agents to close.' };
  const newest = cands.slice().sort((a, b) => b.slot - a.slot)[0]!;
  return hideOne(newest, 'most recent');
}

// ---------------------------------------------------------------------------
// Starting a background agent: "in the background, research X"
// ---------------------------------------------------------------------------

/**
 * The task a background command hands to a specialist, or null when the turn
 * is not one.
 *
 * The trigger must OPEN the utterance. It used to match anywhere, so
 * "change the background to blue" spawned a specialist on "to blue", and any
 * sentence with "background" in it started an agent on whatever followed. A
 * phrase also needs its punctuation ("In the background, X", "Background: X"):
 * "background noise is loud", "in the background music keeps playing" and
 * "in the background of this photo, what is that car" are not commands. The
 * cost is that an unpunctuated "in the background research X" goes to the
 * model, which can still start an agent through its own, gated, tool.
 */
export function parseBackgroundTask(text: string): string | null {
  const re = new RegExp(
    LEAD_IN +
      '(?:in the background[,:]\\s*|background[,:]\\s*|(?:spawn|start|launch) (?:a |an )?background\\s+(?:agent|task)\\s+(?:to\\s+|that\\s+)?)(.+)',
    'i',
  );
  const m = re.exec(text);
  if (!m) return null;
  const task = (m[1] ?? '').trim();
  return task.length < 3 ? null : task;
}

/**
 * What the pebble says when a voice "in the background, X" was not started
 * (#932). It never says the agent is running. A spawn that needs approval
 * has raised a card for the whole request, and says so.
 */
export function backgroundRefusalReply(err: unknown): string {
  if (err instanceof AgentLifecycleRefusal) {
    if (err.kind === 'approval_required') {
      return err.approvalId
        ? "Starting that background agent needs your approval. I've put up a card for it."
        : "Starting that background agent needs your approval, and I can't ask for it from here.";
    }
    if (err.kind === 'halted') return "Jarvis is paused, so I can't start a background agent.";
    if (err.kind === 'too_many_waiting') {
      return "Several requests to start background agents are already waiting for your approval. Decide on those first.";
    }
    return "I'm not allowed to start background agents.";
  }
  if (err instanceof TaskHaltedError) return "Jarvis is paused, so I can't start a background agent.";
  if (err instanceof HttpError && err.status === 400 && err.message.includes(`limit is ${AGENT_TASK_MAX_CHARS}`)) {
    return "That task is too long for me to start as one background agent. Say a shorter version.";
  }
  return "I couldn't start that background task.";
}
