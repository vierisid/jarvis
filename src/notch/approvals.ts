/**
 * Approvals on the notch: one line, one yes.
 *
 * Every pending approval the product holds becomes an item in the inbox
 * (./inbox.ts). Nothing about approving is decided here. The yes goes through
 * the one decision function every surface uses (daemon/approval-decision.ts),
 * so "decided once" and every refusal it makes hold for the notch as they do
 * for the dashboard.
 *
 * A key approves whatever the notch can show whole: a shell command, a file
 * write, a delete, an install, a message, stopping an agent. The rule a
 * spoken yes follows (roles/authority.ts: nothing destructive by voice) is
 * not applied here, by the owner's decision of 13 November 2026: a key press
 * is not a word that may have been misheard, the line names the action, and
 * the fuse gives three seconds to take it back. A destructive request is
 * shown with a careful face, and that is all that marks it.
 *
 * Three things a key does not approve. The line says why, and yes on it
 * opens the dashboard:
 *
 *   - a payment. Never (approvalDashboardOnly).
 *   - a request that needs on-screen review (the same function): the product
 *     refuses it from every surface but the dashboard.
 *   - a sentence longer than three lines of the notch, or one that could
 *     be a look-alike. The rule of every surface smaller than
 *     the dashboard: what cannot be read whole is not offered for a yes.
 *
 * A yes is not acted on at once. A fuse burns first, and Esc takes it back:
 * that is the undo window. The approval stays pending for all of it, so
 * nothing has to be undone: if the fuse is taken back, or the page goes away
 * before it has burnt, nothing was ever decided. If the dashboard decides in
 * the meantime, the decision function says so and the notch passes that on.
 *
 * Esc is a no. It denies the request through the same decision function, so
 * it is gone from the notch, the dashboard and the count, and the agent that
 * asked is told no. That holds for every line here, the ones a key cannot
 * approve included: a payment can be refused from anywhere. (Esc inside the
 * fuse is different: it takes back the yes just given, and the offer is
 * there again.)
 *
 * A line left alone until it folds is not a no. It goes back to the count,
 * and comes round again. Looking away decides nothing.
 *
 * The approvals are found by looking, once a second, the way the tray and
 * the toast find them: nothing in the product announces them to listeners.
 */
import { approvalIntentParts, boundedApprovalLabel, toastColumns, toastLookAlike } from '../authority/approval-delivery.ts';
import { approvalDashboardOnly, approvalIntentFromContext, approvalNeedsClick, executionState } from '../authority/approval.ts';
import type { ApprovalRequest } from '../authority/approval.ts';
import { approvalIsWatched } from '../authority/approval-provenance.ts';
import { ownerWordAskedAboutSend, ownerWordAskedAfterOutside, ownerWordGuardsLowered, ownerWordLineOf } from '../authority/owner-word.ts';
import type { ApprovalDecisionOutcome } from '../daemon/approval-decision.ts';
import { impactFromCategory } from '../roles/authority.ts';
import { notchAskedHow, type NotchActions } from './actions.ts';
import { playDecidable } from './decide.ts';
import type { NotchInbox, NotchItem, NotchItemEnd } from './inbox.ts';
import type { NotchBlock, NotchPart } from './protocol.ts';
import type { NotchStage } from './stage.ts';

/** How long the fuse burns between a yes and the decision. */
export const NOTCH_APPROVAL_FUSE_MS = 3000;
/** How often the pending approvals are looked at. */
export const NOTCH_APPROVAL_LOOK_MS = 1000;
/** An approval older than this when first seen joins the count without speaking up. */
const FRESH_MS = 60_000;

/**
 * The most columns of an action's sentence the notch offers for a yes: three
 * lines of ordinary text beside the eyes and the hint. The notch grows a line
 * at a time and breaks a long path or URL where the line ends, so nothing of
 * a sentence this long is hidden (measured in the page with commands, paths,
 * URLs and runs with no space at all, up to 240 columns). Past three lines it
 * is no longer a line to answer at a glance, and the dashboard is the place.
 * Measured as the toast measures, so a character of unknown width counts as
 * not fitting.
 */
export const NOTCH_APPROVABLE_COLUMNS = 200;
/** The most of a sentence a line shows when it is not shown whole. */
const SHOWN_COLUMNS = 100;

/**
 * How the notch may answer a request: `key` when yes approves it, otherwise
 * why it must be approved in the dashboard.
 */
export type NotchApprovalWay = 'key' | 'sheet' | 'payment' | 'too_long' | 'look_alike';

/**
 * The longest exact sentence that is shown as it is, on one line. Anything
 * longer, and anything that has to be reviewed on screen, is shown as a
 * sentence in plain words with the exact action under it (way `sheet`).
 * Decided by the owner on 13 November 2026: a person should be asked "Look up
 * where Steam is installed?", not shown a registry query.
 */
export const NOTCH_PLAIN_LINE_COLUMNS = 60;
/** The most of an exact action a sheet shows whole. Past this the dashboard is the place. */
export const NOTCH_SHEET_COLUMNS = 3000;
/** How long an approval's sheet stays up unanswered before it goes back to the count. */
export const NOTCH_APPROVAL_SHEET_MS = 30_000;
/** How long the plain words are waited for before the line is shown without them. */
export const NOTCH_APPROVAL_WORDS_MS = 4000;

/** How long a sheet waits to hear what on the screen its action would land on. It is a read on the same machine. */
export const NOTCH_APPROVAL_WHERE_MS = 1500;

/** The most of a place on the screen a sheet shows. */
const PLACE_COLUMNS = 160;

/**
 * A place on the screen as a sheet shows it. It is text the screen wrote, so
 * what cannot be seen is taken out of it and it is kept to one short line.
 */
export function notchApprovalPlace(place: string | null | undefined): string | null {
  if (typeof place !== 'string') return null;
  const clean = place.replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  const points = [...clean];
  return points.length <= PLACE_COLUMNS ? clean : `${points.slice(0, PLACE_COLUMNS - 1).join('').trimEnd()}…`;
}

/** What is asked when nobody could say it in plain words: by what kind of thing it is. */
/**
 * The question of a request the owner's word asked about after outside content (a send not asked for, a click nothing
 * can look at, a guard lowered): fixed words, the kind of thing it is and the protection it lowers, never a model's
 * paraphrase of arguments that the outside content may have written (owner, 10 Dec 2026, R2-6). Null for any other.
 */
/** A send asked about after outside content, said as a send by the way it is made. */
function sendSaid(request: Pick<ApprovalRequest, 'action_category'>): string {
  switch (request.action_category) {
    case 'send_email': return 'Send an email?';
    case 'send_message': return 'Send a message?';
    case 'control_app': return 'Send something from an app on your screen?';
    case 'access_browser': return 'Send something from the browser?';
    case 'execute_command': return 'Send something by running a command on this computer?';
    default: return 'Send something?';
  }
}

export function notchApprovalHeadline(request: Pick<ApprovalRequest, 'action_category' | 'reason'>): string | null {
  if (!ownerWordAskedAfterOutside(request.reason)) return null;
  // A send is said as one, whatever tool makes it: Enter in a chat is a control_app call (review A6).
  if (ownerWordAskedAboutSend(request.reason)) return sendSaid(request);
  const kind = notchApprovalFallback(request);
  const guards = ownerWordGuardsLowered(request.reason);
  return guards ? `${kind} It lowers ${guards}.` : kind;
}

export function notchApprovalFallback(request: Pick<ApprovalRequest, 'action_category'>): string {
  switch (request.action_category) {
    case 'execute_command': return 'Run a command on this computer?';
    case 'control_app': return 'Do this in an app on your screen?';
    case 'access_browser': return 'Do this in the browser?';
    case 'write_data': return 'Write or change a file?';
    case 'delete_data': return 'Delete something?';
    case 'install_software': return 'Install or remove software?';
    case 'modify_settings': return 'Change a setting?';
    case 'send_email': return 'Send an email?';
    case 'send_message': return 'Send a message?';
    case 'spawn_agent': return 'Hand this to another agent?';
    case 'terminate_agent': return 'Stop an agent?';
    default: return 'Allow this?';
  }
}

/** Whether the call carries any argument at all. One that cannot be read counts as carrying some. */
function hasArguments(request: Pick<ApprovalRequest, 'tool_arguments'>): boolean {
  try {
    const args: unknown = JSON.parse(request.tool_arguments);
    return !(args && typeof args === 'object' && !Array.isArray(args) && Object.keys(args).length === 0);
  } catch {
    return true;
  }
}

/**
 * The exact action, for the paper under the plain words. For a command it is
 * the gate's own sentence, which holds every character of it. For an action
 * on screen that sentence is only "review this", so the tool and each of its
 * arguments are written out as they will be used.
 */
export function notchApprovalExact(request: ApprovalRequest): string[] {
  // The model's own one-line intent is the whole of what it declared.
  if (request.tool_name === 'request_approval') return [notchApprovalSentence(request)];
  const gate = approvalIntentFromContext(request);
  const onScreen = approvalNeedsClick(request);
  // A sentence the tool's own gate wrote for a card holds the action whole
  // (a command with every character of it): it is the exact action.
  if (gate && !onScreen) return [notchApprovalSentence(request)];
  // An action on screen: the gate's sentence says what is acted on (the
  // element's label, the app, what it may send or delete), and the arguments
  // say with what. Both are shown. A tool with no sentence of its own is
  // never shown by its name alone: its arguments are what is approved.
  // (With no arguments at all its name is the whole of it.)
  if (!gate && !onScreen && !hasArguments(request)) return [notchApprovalSentence(request)];
  const lines = gate ? [notchApprovalSentence(request), request.tool_name] : [request.tool_name];
  try {
    const args: unknown = JSON.parse(request.tool_arguments);
    if (args && typeof args === 'object' && !Array.isArray(args)) {
      for (const [key, value] of Object.entries(args as Record<string, unknown>)) {
        const text = typeof value === 'string' ? value : JSON.stringify(value);
        // Text of several lines (a poem to type, a note to write) is shown as
        // its lines, under the name of what it is.
        const parts = text.split(/\r\n|\r|\n/);
        if (parts.length === 1) lines.push(`${key}: ${text}`);
        else lines.push(`${key}:`, ...parts);
      }
    }
  } catch { /* arguments that are not an object are shown as they are */
    lines.push(request.tool_arguments);
  }
  // A key or typed text that sends a line into a terminal: the line it runs, which its arguments (often a bare Enter) do not show.
  const line = ownerWordLineOf(request.reason ?? '');
  if (line !== null) lines.push(`runs in the terminal: ${line}`);
  return lines;
}

/** What the request will do, as one line, whole: the sentence the dashboard card leads with. */
export function notchApprovalSentence(request: ApprovalRequest): string {
  const { action } = approvalIntentParts(request);
  return boundedApprovalLabel(action, action.length);
}

export function notchApprovalWay(request: ApprovalRequest): NotchApprovalWay {
  const only = approvalDashboardOnly(request);
  if (only === 'payment') return 'payment';
  // Measured as one run of text: where its lines break is not part of how
  // long it is. (A carriage return inside a poem once counted as a character
  // of unknown width, and sent the poem to the dashboard as "too long".)
  const exact = notchApprovalExact(request).join(' ').replace(/\s+/g, ' ').trim();
  // Letters that pass for other letters are not shown here at all: the
  // dashboard marks them, a line and a sheet cannot.
  if (toastLookAlike(exact)) return 'look_alike';
  // Something in it that cannot be seen at all (a zero-width space inside an
  // address, a mark that turns the reading order round) is refused the same
  // way: what is approved here must be what is read here.
  if (/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u.test(exact)) return 'look_alike';
  let columns = toastColumns(exact);
  // A sign the width table does not know (an arrow, a trademark sign) is not
  // a reason to refuse: a sheet wraps whatever it is given.
  if (columns === null) columns = Math.max([...exact].length, NOTCH_PLAIN_LINE_COLUMNS + 1);
  if (columns > NOTCH_SHEET_COLUMNS) return 'too_long';
  // What has to be reviewed on screen is reviewed on the notch, which is on
  // that screen: plain words, and the exact action under them.
  if (only === 'click_only') return 'sheet';
  // The model's own one-line intent is already plain words.
  if (request.tool_name === 'request_approval') return columns > NOTCH_APPROVABLE_COLUMNS ? 'sheet' : 'key';
  // A tool that wrote no sentence of its own would be a line with its name
  // and nothing else ("Write file?"): it is a sheet, with its arguments.
  if (approvalIntentFromContext(request) === null && hasArguments(request)) return 'sheet';
  return columns > NOTCH_PLAIN_LINE_COLUMNS ? 'sheet' : 'key';
}

/** A sentence cut for a line that only points at the dashboard, with a mark that it was cut. */
function shortened(sentence: string): string {
  const points = [...sentence];
  return points.length <= SHOWN_COLUMNS ? sentence : `${points.slice(0, SHOWN_COLUMNS - 1).join('').trimEnd()}…`;
}

/**
 * What a machine said an action on the screen would land on. `pays` when what
 * is there reads as a payment (a button called "Buy now"): the request itself
 * only says "a click", and a payment is never taken on the notch.
 */
export interface NotchApprovalWhere {
  place: string | null;
  pays?: boolean;
}

/** How old a read of the place may be when a sheet is opened with it. The screen moves on. */
const WHERE_FRESH_MS = 5000;

export interface NotchApprovalDeps {
  approvalManager: {
    getPending(): ApprovalRequest[];
    getRequest(requestId: string): ApprovalRequest | null;
  };
  /** Approves through the product's own decision function, as the notch. */
  approve(requestId: string): Promise<ApprovalDecisionOutcome>;
  /** Denies through the same function, as the notch. */
  deny(requestId: string): Promise<ApprovalDecisionOutcome>;
  /** Opens the dashboard on the machine whose notch was answered. */
  openDashboard?: (sidecarId: string | null) => void;
  /**
   * What the request would do, as one question in plain words ("Look up where
   * Steam is installed?"). Asked of something that sees only the tool and its
   * arguments, never the conversation. Null when it cannot say.
   */
  describe?: (request: ApprovalRequest) => Promise<string | null>;
  /**
   * What on the screen the request would land on, as that machine reads it
   * now: 'Button "Send" in "Inbox - Outlook"'. A click or a key press is
   * approved by what it lands on, and "element 12" or "x 640, y 300" says
   * nothing about that. It is text from the screen: it goes on the sheet's
   * paper for the person to read, as it is, and to nobody else. Null when the
   * request acts on nothing on screen, or it cannot be said.
   */
  where?: (request: ApprovalRequest) => Promise<NotchApprovalWhere | null>;
  whereMs?: number;
  /**
   * Whether an instruction the person gave on the notch is stopped at this
   * request right now. Then it does not fold and its sheet does not time
   * out: it is the one thing they are waiting on, and if it left the notch
   * there would be nothing left to say yes to.
   */
  mine?: (requestId: string) => boolean;
  /**
   * Where a yes given here is written down with what the owner had before
   * them (./actions.ts). The approval itself and its audit are the product's.
   */
  actions?: NotchActions | null;
  now?: () => number;
  fuseMs?: number;
  wordsMs?: number;
  sheetMs?: number;
  clock?: { setTimeout(fn: () => void, ms: number): unknown };
  log?: (line: string) => void;
}

export interface NotchApprovals {
  /** Looks at the pending approvals now, and brings the inbox in line with them. */
  sync(): void;
  /** The item id an approval has in the inbox. */
  itemId(requestId: string): string;
  /**
   * The person is waiting on this one: an instruction they gave on the notch
   * has stopped for it. It takes the notch now, whatever is on it.
   */
  raise(requestId: string): void;
}

const em = (text: string): NotchPart => ({ em: text });

/** One sentence, with its last full stop taken off so another mark can follow. */
const bare = (sentence: string): string => sentence.replace(/[.\s]+$/u, '');

export function attachNotchApprovals(inbox: NotchInbox, deps: NotchApprovalDeps): NotchApprovals {
  const now = deps.now ?? Date.now;
  const fuseMs = deps.fuseMs ?? NOTCH_APPROVAL_FUSE_MS;
  const log = deps.log ?? ((line: string) => console.log(line));
  const itemId = (requestId: string): string => `approval:${requestId}`;
  /** Approvals that have an item, by request id. */
  const known = new Set<string>();
  /**
   * Approvals the person has said yes to on the notch, from that yes until
   * the notch has said what came of it. If one is decided somewhere else in
   * that time, the line does not just leave: its own script finds out and
   * says so.
   */
  const answering = new Set<string>();

  /** The plain words for a request, once somebody has said them. Null: nobody could. */
  const words = new Map<string, string | null>();
  const preparing = new Map<string, Promise<void>>();
  const wordsMs = deps.wordsMs ?? NOTCH_APPROVAL_WORDS_MS;
  const sheetMs = deps.sheetMs ?? NOTCH_APPROVAL_SHEET_MS;
  const after = deps.clock ? (fn: () => void, ms: number) => deps.clock!.setTimeout(fn, ms) : (fn: () => void, ms: number) => setTimeout(fn, ms);

  /** Has the plain words fetched for a request that will be shown with them. Never waits longer than `wordsMs`. */
  function prepare(request: ApprovalRequest): Promise<void> {
    if (words.has(request.id) || notchApprovalWay(request) !== 'sheet') return Promise.resolve();
    // Asked after outside content: its fixed words, and no paraphrase is asked for.
    const fixed = notchApprovalHeadline(request);
    if (fixed !== null) { words.set(request.id, fixed); return Promise.resolve(); }
    const describe = deps.describe;
    if (!describe) return Promise.resolve();
    const running = preparing.get(request.id);
    if (running) return running;
    const made = new Promise<void>((resolve) => {
      let settled = false;
      const done = (said: string | null): void => {
        if (settled) return;
        settled = true;
        words.set(request.id, said);
        preparing.delete(request.id);
        resolve();
      };
      after(() => done(null), wordsMs);
      describe(request).then(
        (said) => done(said && said.trim() ? said.trim() : null),
        (error: unknown) => {
          log(`[notch] an approval could not be put in plain words: ${error instanceof Error ? error.message : String(error)}`);
          done(null);
        },
      );
    });
    preparing.set(request.id, made);
    return made;
  }

  /** What on the screen a request would land on, as the machine last said, and when. Null text: it could not say, or nothing. */
  const places = new Map<string, { text: string | null; at: number }>();
  /** Requests whose place reads as a payment. They are not taken on the notch. */
  const paying = new Set<string>();
  const locating = new Map<string, Promise<void>>();
  /** The sheet that is open for a request hears when its place has been read again. */
  const placeListeners = new Map<string, () => void>();
  const whereMs = deps.whereMs ?? NOTCH_APPROVAL_WHERE_MS;

  /**
   * Has the place on the screen read for a request that is shown on a sheet.
   * The promise never waits longer than `whereMs`; the read itself is taken
   * whenever it answers, also later, and an open sheet is told. `again` reads
   * it anew when what is known is old: a sheet can come back minutes later,
   * and what was in front then is not what is in front now.
   */
  function locate(request: ApprovalRequest, again = false): Promise<void> {
    const where = deps.where;
    if (!where || notchApprovalWay(request) !== 'sheet') return Promise.resolve();
    const known = places.get(request.id);
    if (known && !(again && now() - known.at > WHERE_FRESH_MS)) return Promise.resolve();
    const running = locating.get(request.id);
    if (running) return running;
    const made = new Promise<void>((resolve) => {
      const take = (read: NotchApprovalWhere | null): void => {
        locating.delete(request.id);
        places.set(request.id, { text: notchApprovalPlace(read?.place), at: now() });
        // Once it has read as a payment it stays one: a second read of a page
        // that has moved on does not make the first click any less of one.
        if (read?.pays === true) paying.add(request.id);
        resolve();
        placeListeners.get(request.id)?.();
      };
      after(() => resolve(), whereMs);
      where(request).then(take, (error: unknown) => {
        log(`[notch] where an approval would land could not be read: ${error instanceof Error ? error.message : String(error)}`);
        take(null);
      });
    });
    locating.set(request.id, made);
    return made;
  }

  /** The paper under the question: where on the screen it lands, when that is known, then the exact action. */
  const paper = (request: ApprovalRequest): NotchPart[][] => {
    const place = places.get(request.id)?.text;
    return [...(place ? [`On screen: ${place}`] : []), ...notchApprovalExact(request)].map((line): NotchPart[] => [line]);
  };

  /** The question a request is asked with: its plain words, or what kind of thing it is. */
  const question = (request: ApprovalRequest): string => words.get(request.id) ?? notchApprovalHeadline(request) ?? notchApprovalFallback(request);

  const pendingRequest = (requestId: string): ApprovalRequest | null => {
    const request = deps.approvalManager.getRequest(requestId);
    return request && request.status === 'pending' ? request : null;
  };

  /** What happened to a request the notch did not get to decide. */
  const decidedElsewhere = (requestId: string): NotchPart[] => {
    const request = deps.approvalManager.getRequest(requestId);
    if (!request) return ['That request is gone.'];
    if (request.status === 'denied') return ['Already denied. Nothing was run.'];
    if (request.status === 'expired') return ['It expired before you answered. Nothing was run.'];
    return ['Already decided in the dashboard.'];
  };

  async function play(requestId: string, stage: NotchStage): Promise<NotchItemEnd> {
    // Each time round: the offer, then the fuse. Taking the fuse back returns
    // to the offer, which is where it came from.
    for (;;) {
      const request = pendingRequest(requestId);
      if (!request) return 'settled';
      const sentence = notchApprovalSentence(request);
      // What it lands on reads as a payment: it is one, whatever the request calls itself.
      const landsOnPayment = paying.has(requestId);
      const way = landsOnPayment ? 'payment' : notchApprovalWay(request);
      if (way !== 'key') {
        // The reason first, then the thing itself, with nothing after it: a
        // line that wraps must not start with a stray full stop.
        const shown = em(bare(shortened(landsOnPayment ? (places.get(requestId)?.text ?? sentence) : sentence)));
        if (way === 'sheet') {
          const end = await playSheet(request, stage);
          // Its place turned out to be a payment while the sheet was up.
          if (end === 'again') continue;
          return end;
        }
        const why: NotchPart[] = landsOnPayment
          ? ['That looks like a payment. I never take one on a key: ', shown]
          : way === 'payment'
          ? ['A payment. I never take that on a key: ', shown]
          : way === 'too_long'
            ? ['Too long to show whole here, so it is approved in the dashboard: ', shown]
            : ['Some of its letters could be look-alikes, so it is approved in the dashboard: ', shown];
        const answer = await stage.offer(why, 'open', { mood: 'careful' });
        if (answer.act === 'no') return refuse(requestId, stage);
        if (answer.act !== 'yes') return 'waits';
        deps.openDashboard?.(stage.from());
        await stage.say(['It is open in the dashboard.'], 1800);
        return 'waits';
      }

      // The one thing that marks a request that cannot be taken back once it
      // has run: a careful face.
      const destructive = impactFromCategory(request.action_category) === 'destructive';
      const waitedOn = deps.mine?.(requestId) === true;
      const answer = await stage.offer([`${bare(sentence)}?`], 'approve', { ...(destructive ? { mood: 'careful' as const } : {}), ...(waitedOn ? { fold: 0 } : {}) });
      if (answer.act === 'no') return refuse(requestId, stage);
      // Left alone until it folded: it waits, and comes round again.
      if (answer.act !== 'yes') return 'waits';
      const end = await approveOn(requestId, stage, { seen: 'line', what: bare(sentence), say: [`${bare(sentence)}…`] });
      // Taken back: the offer again.
      if (end === 'undo' || end === 'again') continue;
      return end;
    }
  }

  /**
   * A request asked in plain words, with the exact action on a sheet of paper
   * under them, so that what is approved is on screen at the moment of the
   * yes. Yes burns the fuse and decides. Esc is no. A click somewhere else is
   * neither: the sheet stays, and goes back to the count if left alone.
   */
  async function playSheet(first: ApprovalRequest, stage: NotchStage): Promise<NotchItemEnd | 'again'> {
    const requestId = first.id;
    for (;;) {
      const request = pendingRequest(requestId);
      if (!request) return 'settled';
      if (paying.has(requestId)) return 'again';
      const asked = question(request);
      const destructive = impactFromCategory(request.action_category) === 'destructive';
      const id = stage.id();
      const blocks = (): NotchBlock[] => [
        { kind: 'paper', lines: paper(request) },
        { kind: 'note', say: ['Under the question is exactly what will be done.'] },
      ];
      stage.put({
        id, kind: 'sheet', say: [asked], yes: 'approve', stay: true, ...(destructive ? { mood: 'careful' as const } : {}),
        blocks: blocks(),
      });
      // The place is read again when what is known is old, or was never
      // read in time. When it is in, the paper says it; and if it reads as a
      // payment the sheet is taken away, whatever has been pressed meanwhile.
      let turned: () => void = () => {};
      const pays = new Promise<'pays'>((resolve) => { turned = () => resolve('pays'); });
      placeListeners.set(requestId, () => {
        if (stage.ended()) return;
        if (paying.has(requestId)) { turned(); return; }
        stage.surface.update(id, { blocks: blocks() });
      });
      void locate(request, true);
      // Opened before anybody had worded it: the question is the kind of
      // thing it is, and becomes the plain words when they are in. The exact
      // action under it does not change.
      if (deps.describe && !words.has(requestId)) {
        void prepare(request).then(() => {
          if (!stage.ended() && words.get(requestId)) stage.surface.update(id, { say: [words.get(requestId)!] });
        });
      }
      // One the person's own instruction is stopped at stays until it is answered.
      const waitedOn = deps.mine?.(requestId) === true;
      const left = waitedOn ? new Promise<null>(() => {}) : stage.wait(sheetMs).then(() => null);
      left.catch(() => {});
      let answer: Awaited<ReturnType<NotchStage['answer']>> | 'pays' | null;
      try {
        answer = await Promise.race([stage.answer(id, ['yes', 'no']), left, pays]);
      } finally {
        placeListeners.delete(requestId);
      }
      if (answer === 'pays') return 'again';
      // Left alone: it waits, and comes round again.
      if (!answer) return 'waits';
      if (answer.act === 'no') return refuse(requestId, stage);
      // In the words that were on the sheet when yes was given.
      const said = bare((words.get(requestId) ?? asked).replace(/\?+$/, ''));
      // The read came in while the fuse burned, and it is a payment: asked once the fuse has burnt.
      const end = await approveOn(requestId, stage, { seen: 'sheet', what: said, say: [`${said}…`] }, () => (paying.has(requestId) ? 'again' : null));
      if (end === 'undo') continue;
      return end;
    }
  }

  /**
   * Esc on the line: no. The request is denied, and nothing more is said
   * about it: the notch shakes its head and goes on to what is next, so a
   * row of them can be turned down one key each.
   */
  async function refuse(requestId: string, stage: NotchStage): Promise<NotchItemEnd> {
    answering.add(requestId);
    let outcome: Awaited<ReturnType<typeof deps.deny>> | null = null;
    try {
      outcome = await deps.deny(requestId);
    } catch (error) {
      log(`[notch] an approval could not be denied: ${error instanceof Error ? error.message : String(error)}`);
      await stage.say(['That did not go through. It still waits.'], 2600, { mood: 'sorry', mark: 'fail' });
      return 'waits';
    } finally {
      answering.delete(requestId);
    }
    // Decided somewhere else a moment before (approved in the dashboard): the no came too late, and the
    // notch does not shake its head as if it had been turned down while the thing runs.
    if (outcome?.status === 'already_decided') {
      await stage.say(decidedElsewhere(requestId), 2600);
      return 'settled';
    }
    stage.surface.act({ gesture: 'shake' });
    return 'settled';
  }

  /** What the yes came to once its fuse burnt: a payment after all, a decision that broke, or the decision. */
  type Decided = { paying: true } | { broke: true } | { outcome: ApprovalDecisionOutcome } | { unread: Extract<ApprovalDecisionOutcome, { status: 'approved' }> };

  /**
   * The yes was given on the line or the sheet: the fuse, the decision, and the one entry of what came of
   * it (./decide.ts), then what came of it said. `undo`: the fuse was taken back. `still` is asked once the
   * fuse has burnt.
   */
  async function approveOn(requestId: string, stage: NotchStage, yes: { seen: 'line' | 'sheet'; what: string; say: NotchPart[] }, still?: () => 'again' | null): Promise<NotchItemEnd | 'again' | 'undo'> {
    // How the yes that was just given was given: read before the fuse answers.
    const how = notchAskedHow(stage);
    answering.add(requestId);
    try {
      const played = await playDecidable<'again', Decided>(stage, {
        asked: { seen: yes.seen, how },
        fuse: { say: yes.say, ms: fuseMs, extras: { mood: 'work' } },
        // Nobody saw the fuse burn out: a request still pending comes round again. One decided meanwhile
        // (the dashboard) says how it was.
        lost: () => (pendingRequest(requestId) ? ['It still waits.'] : decidedElsewhere(requestId)),
        ...(still ? { still } : {}),
        act: async () => {
          // Whatever road led here: what lands on a payment is not approved on the notch.
          if (paying.has(requestId)) return { outcome: null, result: { paying: true } };
          let outcome: ApprovalDecisionOutcome;
          try {
            outcome = await deps.approve(requestId);
          } catch (error) {
            log(`[notch] an approval could not be decided: ${error instanceof Error ? error.message : String(error)}`);
            return { outcome: null, result: { broke: true } };
          }
          if (outcome.status !== 'approved') return { outcome: null, result: { outcome } };
          try {
            // Run by whoever waited for the answer, what came of it is not known here: it was handed on.
            const came = outcome.error ? 'failed' : outcome.executed ? executionState(outcome.request) : 'handed';
            return { outcome: came === 'handed' ? 'handed' : came === 'committed' ? 'done' : came === 'unknown' ? 'unsure' : 'not_done', result: { outcome } };
          } catch (error) {
            // It was approved: what came of it could not be read, and that is not "it did not go through".
            log(`[notch] what came of an approval could not be read: ${error instanceof Error ? error.name : 'error'}`);
            return { outcome: 'unsure', result: { unread: outcome } };
          }
        },
        // The yes, with what was before the owner when it was given. The approval and its receipt are the
        // product's own record, and so is its audit: nothing is written there from here.
        entry: (outcome, asked, result) => ({
          kind: 'approval', ref: `approval:${requestId}`, approvalId: requestId, what: yes.what, asked, outcome,
          target: (result && 'unread' in result ? result.unread.request?.tool_name : result && 'outcome' in result && result.outcome.status === 'approved' ? result.outcome.request?.tool_name : null) ?? null,
        }),
      }, deps);
      if (played.took === 'undo') return 'undo';
      if (played.took === 'held') return played.held;
      // Nobody saw the fuse burn out: the yes is not acted on.
      if (played.took !== 'acted') return 'waits';
      return await decide(stage, requestId, played.result);
    } finally {
      answering.delete(requestId);
    }
  }

  /** The fuse has burnt and the yes was decided: say what came of it. */
  async function decide(stage: NotchStage, requestId: string, decided: Decided): Promise<NotchItemEnd> {
    if ('paying' in decided) {
      await stage.say(['That looks like a payment. It is approved in the dashboard.'], 2600, { mood: 'careful' });
      return 'waits';
    }
    if ('broke' in decided) {
      await stage.say(['That did not go through. It still waits.'], 2600, { mood: 'sorry', mark: 'fail' });
      return 'waits';
    }
    if ('unread' in decided) {
      await stage.say(['Approved, but I cannot tell whether it happened. Check before asking again.'], 3600, { mood: 'worried', mark: 'fail' });
      return 'settled';
    }
    const outcome = decided.outcome;

    switch (outcome.status) {
      case 'already_decided':
        await stage.say(decidedElsewhere(requestId), 2600);
        return 'settled';
      case 'needs_dashboard':
        await stage.say(['That one is approved in the dashboard.'], 2600, { mood: 'careful' });
        return 'waits';
      case 'held':
        // Three reasons a yes is held, and each has its own true sentence. (With watching off it said "I was
        // stopped", which it was not.)
        await stage.say([outcome.state === 'paused'
          ? 'I am paused, so this waits. Wake me, then say yes again.'
          : outcome.state === 'awareness_off'
            ? 'This acts on your screen, and watching is switched off. It waits until my eyes are open.'
            : 'I was stopped, so this cannot be approved.'], 3600, { mood: 'careful' });
        return 'waits';
      case 'denied':
        return 'settled';
      case 'approved': {
        if (outcome.error) {
          await stage.say(['Approved, but it could not be started.'], 3000, { mood: 'sorry', mark: 'fail' });
          return 'settled';
        }
        // Run by whoever was waiting for the answer, not here: an agent in
        // the middle of its work, or a workflow that now goes on.
        if (!outcome.executed) {
          // Nothing has been done yet: whoever was waiting for the answer does it now.
          await stage.say([outcome.request?.tool_name === 'request_approval' ? 'Approved.' : 'Approved. Doing it now.'], 1800, { mood: 'happy', mark: 'check' });
          return 'settled';
        }
        const state = executionState(outcome.request);
        if (state === 'committed') {
          await stage.say(['Done.'], 1800, { mood: 'happy', mark: 'check' });
        } else if (state === 'blocked') {
          await stage.say(['Approved, but it was not run. The dashboard says why.'], 3200, { mood: 'careful', mark: 'fail' });
        } else if (state === 'unknown') {
          await stage.say(['Approved, but I cannot tell whether it happened. Check before asking again.'], 3600, { mood: 'worried', mark: 'fail' });
        } else {
          await stage.say(['Approved, but it failed.'], 3000, { mood: 'sorry', mark: 'fail' });
        }
        return 'settled';
      }
    }
  }

  function item(request: ApprovalRequest, raised = false): NotchItem {
    const requestId = request.id;
    return {
      // One the person's own instruction is waiting on: it takes the notch,
      // and when something urgent takes the notch from it for a moment, it
      // has it back afterwards. Handed to the work line instead, the notch
      // said "Waiting for your yes." with nothing on it to say yes to.
      ...(raised ? { urgent: true, returns: true } : {}),
      id: itemId(requestId),
      subject: itemId(requestId),
      // An agent stopped in the middle of its work is a running clock: it
      // gives up waiting after a while. The rest can wait.
      class: request.execution_mode === 'inline' ? 'clock' : 'rest',
      // What was already waiting when the notch came up joins the count
      // quietly, as the toast leaves a backlog alone.
      speaks: raised || now() - request.created_at < FRESH_MS,
      title: () => {
        const current = deps.approvalManager.getRequest(requestId) ?? request;
        return [words.get(requestId) ?? shortened(notchApprovalSentence(current))];
      },
      check: () => pendingRequest(requestId) !== null,
      play: (stage) => play(requestId, stage),
    };
  }

  function sync(): void {
    let pending: ApprovalRequest[];
    try {
      pending = deps.approvalManager.getPending();
    } catch (error) {
      log(`[notch] the pending approvals could not be read: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    const ids = new Set(pending.map((request) => request.id));
    // Oldest first, so the count's order is the order they were asked in.
    for (const request of [...pending].sort((a, b) => a.created_at - b.created_at)) {
      // A step of something the owner watches being done is shown with that job, in its place (people.ts).
      // As a line of its own here it could be said yes to after the job was stopped, or twice.
      if (approvalIsWatched(request)) continue;
      if (known.has(request.id)) continue;
      known.add(request.id);
      arrive(request, false);
    }
    for (const requestId of [...known]) {
      if (ids.has(requestId) || answering.has(requestId)) continue;
      known.delete(requestId);
      words.delete(requestId);
      places.delete(requestId);
      paying.delete(requestId);
      // Decided, expired or withdrawn somewhere else: the line leaves by itself.
      inbox.remove(itemId(requestId));
    }
  }

  function raise(requestId: string): void {
    const request = pendingRequest(requestId);
    if (!request || inbox.showing() === itemId(requestId)) return;
    known.add(requestId);
    arrive(request, true);
  }

  /**
   * Puts a request in the inbox, once its plain words are there (or were not
   * to be had in time). Until then whatever is on the notch stays on it.
   */
  function arrive(request: ApprovalRequest, raised: boolean): void {
    const add = (): void => {
      // Decided while its words were being found, or already on the notch.
      if (!pendingRequest(request.id) || !known.has(request.id) || inbox.showing() === itemId(request.id)) return;
      inbox.add(item(request, raised));
    };
    // One that will not speak up (it was already waiting when the notch came
    // up) is not worded now: that would be a model call for every old
    // request at every start. It is worded when it is opened.
    const speaks = raised || now() - request.created_at < FRESH_MS;
    if (!speaks || (!deps.describe && !deps.where) || notchApprovalWay(request) !== 'sheet') { add(); return; }
    void Promise.all([prepare(request), locate(request)]).then(add);
  }

  return { sync, itemId, raise };
}
