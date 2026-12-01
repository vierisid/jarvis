import { test, expect, describe } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isUntrustedSourceTool } from './untrusted.ts';

/**
 * Two privileges in roles/untrusted.ts are safe only because of WHO calls them.
 * A comment cannot hold that, because both failure modes are silent and both end
 * with attacker-controlled text outside an untrusted block -- so the caller set
 * is derived from the source here and asserted.
 *
 * This is the guard #529 wrote for SITE_INSTRUCTION_TOOLS, kept after #560
 * deleted the thing it guarded and pointed at what replaced it.
 */
const SRC = join(import.meta.dir, '..');

const sourceFiles = (): string[] =>
  readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    // Vendored workflow engine: a separate tree with its own conventions, and it
    // imports none of this. Walking it costs seconds and finds nothing.
    .filter((f) => !f.startsWith('workflows/activepieces/'));

const importersOf = (needle: string, skip: readonly string[]): string[] =>
  sourceFiles()
    .filter((rel) => !skip.includes(rel))
    .filter((rel) => readFileSync(join(SRC, rel), 'utf8').includes(needle))
    .sort();

describe('the privileges in roles/untrusted.ts stay where they were argued for', () => {
  /**
   * `unsafeUntrustedNoncesForTests` reads delimiter tags out of text. Since #560
   * payloads reach the model byte-exact, so content CAN print a well-formed open
   * line and appear in that list -- which makes this function a boundary locator
   * over attacker-controlled text, the exact shape #560 was filed to remove.
   *
   * It is safe for a test, which already knows which block it built. Production
   * never locates a boundary: it holds the tag because `wrapUntrusted` just drew
   * it. If this test fails, the fix is almost certainly NOT to add the file to
   * the skip list.
   */
  test('no production file locates a delimiter tag', () => {
    expect(importersOf('unsafeUntrustedNoncesForTests', ['roles/untrusted.ts'])).toEqual([]);
  });

  /**
   * `withTrustedTrailer` marks text as repo-authored, and its caller places that
   * text OUTSIDE the untrusted block. Two modules have a reason to, and the
   * test of a third is whether its sentence is written HERE from typed fields,
   * never lifted out of what the other trust domain sent:
   *
   * - `webapp-template-injection.ts`, whose instructions come from
   *   vault/webapp-template-seeds.ts and are not writable by any tool.
   * - `desktop.ts` (#708), whose `launchDirective` returns a fixed repo string
   *   for exactly one reply shape (`success: true` with `window_visible: null`),
   *   decided from those two typed fields and quoting no sidecar text. The
   *   sidecar writes the same advice into the reply's `note`, and that copy
   *   stays inside the frame where it is disclaimed; this one is the brain's own
   *   sentence, which is why it may sit outside.
   */
  test('only the webapp template delivery and the launch directive mint a trusted trailer', () => {
    expect(importersOf('withTrustedTrailer(', ['roles/untrusted.ts'])).toEqual([
      'actions/tools/desktop.ts',
      'actions/tools/webapp-template-injection.ts',
    ]);
  });

  /**
   * A third privilege, created by #582: framing a TOOL RETURN rather than a
   * prompt.
   *
   * Every dispatch caps a tool result at `MAX_TOOL_RESULT_CHARS` BEFORE calling
   * `markUntrustedToolResult`, and that order is what makes `wrapUntrusted`'s
   * "never partially framed" invariant hold there -- the payload is sliced, then
   * the frame is drawn around the sliced text. A caller that frames its own
   * return inverts it, so an upstream slice can drop the closing delimiter and
   * leave the model a block that never ends.
   *
   * `wrapUntrusted` cannot enforce that; only the caller can, by capping its
   * payload itself. `actions/tools/manage-workflow.ts` does
   * (`FRAMED_PAYLOAD_MAX_CHARS`), and it is the only tool that frames a return.
   * Every other caller frames into a PROMPT, where no cap follows. So the set is
   * pinned here the same way the two above are: a second tool-return framer has
   * to come with its own cap and its own line in this list.
   */
  test('only one framing caller is a tool return; the rest frame a prompt', () => {
    expect(importersOf('wrapUntrusted(', ['roles/untrusted.ts'])).toEqual([
      // TOOL RETURN. Owns its own payload cap -- see #582.
      'actions/tools/manage-workflow.ts',
      // Prompts, all of them: no dispatch cap applies after the frame.
      'actions/tools/workflow-composer.ts',
      // F-05 caps file text in the decoder before framing the model's user blocks.
      'brief/chat-transport.ts',
      // F-11 moved the framed legacy awareness prompts out of daemon bootstrap.
      'daemon/awareness-delivery-policy.ts',
      'daemon/event-reactor.ts',
      // A request from another person's Jarvis that the owner said yes to on
      // the notch: cut to what the notch lets be said yes to
      // (PEER_REQUEST_MAX) before it is framed into the prompt of the one
      // background turn that answers it. That turn starts tainted.
      'daemon/notch-peers.ts',
      'goals/rhythm.ts',
      // The notch's call notes: what was heard in a call the owner asked to
      // have listened to, each line cut and the whole capped
      // (NOTCH_CALL_WORDS_MAX_CHARS) before it is framed into the prompt
      // that asks what came out of it. The other side of a call is other
      // people's speech: it reaches this prompt and nothing else.
      'notch/call.ts',
      // What a file that arrived from somebody is, in one sentence: the file's
      // name and the first part of its text (cut to a fixed length before it
      // is framed), or its name beside the picture itself, in the prompt of
      // one bounded question. The answer is one sentence, cut and cleaned,
      // shown to the owner as it is and never acted on.
      'notch/drop-gist.ts',
      // The notch's look around, day one: the beginning of a file from the
      // owner's desktop, cut to a fixed length before it is framed into the
      // prompt that asks for one line about each file.
      'notch/files.ts',
      // The notch's reading of a sentence the fixed words missed (owner decision
      // B15): the window's title and the names of what can be clicked in it,
      // framed into the prompt of one bounded question. Capped before the frame
      // (intentReadScreen): the title to 120 characters, at most 40 names of 60
      // each, the question's own marks and control characters stripped. The
      // answer is a JSON reading, and one that saw the screen never widens what
      // the owner's words cover.
      'notch/intent-read.ts',
      // The notch's mail proposer: a thread, a calendar and the owner's own
      // mails, each cut to its own limit before it is framed into the prompt.
      'notch/mail/proposer.ts',
      // The notch's noticing: the names the window in front gives its things,
      // each cut and capped in number where the read is parsed
      // (pointWindow), framed into the prompt that asks whether one thing
      // there is waiting for the owner.
      'notch/notice.ts',
      // Which file a colleague means when they ask for one by what it is
      // ("the deck"): their words, cut to 200 characters, and the list of
      // the owner's files that may be meant (at most 40 lines, each cut to
      // fixed lengths), each framed into the prompt of one bounded
      // question. The answer is read as numbers of that list and nothing
      // else, and puts a file in front of the owner: it sends nothing.
      'notch/people-files.ts',
      // The notch's "where is": the names of the things in the window in
      // front, each cut and capped in number where the read is parsed,
      // framed into the prompt that asks which one answers.
      'notch/point.ts',
      'roles/prompt-builder.ts',
      'sites/prompt-context.ts',
      // #1155: a forwarded channel message, framed into a turn's history or
      // message. No brain-side cut follows the frame: the dialogue compactor,
      // which cuts what it summarizes, is handed a stand-in
      // (AgentService.loadDialogue), and a Brief turn whose history holds a
      // forward is tainted from those same rows, so it runs on the classic
      // path, which does not compact. Provider per-message truncation (Groq)
      // is a separate gap shared by every prompt framer here.
      // #1313 follow-up: frameGuestMessage, a channel guest's message in a
      // thread the owner reopened in Brief, on the same terms: framed at read
      // time in ChatTurnRepository.historyWithForwards from the whole stored
      // row, and the turn is tainted from those same rows (GUEST_MESSAGE_SOURCE),
      // so it takes the classic path, which does not compact.
      'vault/conversations.ts',
      'vault/extractor.ts',
      // Recalled memory the owner did not enter, framed into the prompt (and
      // tainting the turn). A prompt, so no dispatch cap follows.
      'vault/recall-context.ts',
    ]);
  });

  /**
   * The seam constant is gone. A reintroduced one would mean something is again
   * deciding a trust boundary by matching a string in a tool result.
   */
  test('nothing searches tool results for a site-instructions separator', () => {
    expect(importersOf('SITE_INSTRUCTIONS_MARKER', [])).toEqual([]);
    expect(importersOf('SITE_INSTRUCTION_TOOLS', [])).toEqual([]);
  });

  /**
   * #529's derived caller guard, restored and re-aimed.
   *
   * #529 derived the `withInstructions(` callers from source and compared them
   * to `SITE_INSTRUCTION_TOOLS`. #560 deleted that list, and with it the guard --
   * but the invariant underneath it was never about the list. It is: a tool that
   * returns page content must be FRAMED. The trailer is repo-authored and
   * harmless, so the hazard is not the trailer; it is that
   * `markUntrustedToolResult` returns an unframed result for a tool it does not
   * recognise, and the caller then appends a trailer to it, which reads as a
   * page that was never disclaimed.
   *
   * So this asserts the thing that matters directly, for every tool that emits
   * one. Attribution is "the nearest `name: '...'` above the call", exact for how
   * these tools are declared but not a parser: a COMMENT mentioning
   * `withInstructions(` under another tool would read as a caller and fail here.
   * If that is why it went red, move the mention.
   */
  test('every tool that attaches template instructions is framed, derived from the source', () => {
    const callers = new Set<string>();
    for (const rel of sourceFiles()) {
      const text = readFileSync(join(SRC, rel), 'utf8');
      if (!text.includes('withInstructions(')) continue;
      let current: string | null = null;
      for (const line of text.split('\n')) {
        const declared = /^\s*name: '([a-z_]+)',/.exec(line);
        if (declared) current = declared[1]!;
        if (line.includes('withInstructions(') && current) callers.add(current);
      }
    }
    // Non-vacuous: the producers exist and are found.
    expect([...callers].sort()).toEqual(['browser_navigate', 'browser_snapshot']);
    for (const name of callers) {
      expect(`${name}:${isUntrustedSourceTool(name, 'browser')}`).toBe(`${name}:true`);
    }
  });
});
