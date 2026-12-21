/**
 * Speaking to the notch: the desktop app's recordings, made into words.
 *
 * The desktop app owns the microphone. It opens it when the talk keys go down
 * and closes it when they come up, and tells the brain with one event type,
 * `notch.talk`, in four phases:
 *
 *   start      the keys are down and the microphone is open        {talk_id}
 *   end        the keys came up: here is the recording             {talk_id, voiced_ms, duration_ms, sample_rate, reason} + audio
 *   cancelled  the recording was thrown away where it was made     {talk_id}
 *   refused    the microphone could not be opened                  {reason}
 *
 * Every recording has an id made where the microphone was opened, and that id
 * is all that ties its audio to an instruction (./asks.ts). An `end` whose id
 * is not the recording that is open is dropped unread. That, with the ledger,
 * is why a recording that was turned away can never run: nothing here looks
 * up "the latest" anything.
 *
 * Too little speech (the desktop app counts the voiced milliseconds) is never
 * sent to be transcribed. Transcription has its own time limit, because four
 * of the five providers have none. Words that are only punctuation are not
 * words. Each of these ends in the same sentence on the notch.
 *
 * Neither the audio nor the words are in an event's payload: payloads are not
 * private (see the skip list where sidecar events are broadcast).
 */
import { NOTCH_NAME } from './name.ts';
import { ATTACHMENT_LIMITS } from '../brief/attachment-contracts.ts';
import { hasSpokenContent } from '../voice/wake-phrase.ts';
import type { NotchAskFile, NotchAsks } from './asks.ts';
import type { NotchFeatureDef } from './feature.ts';

export const NOTCH_TALK_EVENT = 'notch.talk';
/** Less voiced sound than this is not an instruction: nothing is transcribed. */
export const NOTCH_TALK_MIN_VOICED_MS = 150;
/**
 * Under this much voice a recording is one word or two. Speech-to-text, given
 * near silence or somebody else's voice across the room, writes a stock line
 * rather than nothing. So for so short a recording the stock lines are not
 * taken as words (NOTCH_TALK_FILLER).
 */
export const NOTCH_TALK_SHORT_MS = 700;
/** Lines speech-to-text writes for audio with no words in it. Compared in lower case, without punctuation. */
export const NOTCH_TALK_FILLER: ReadonlySet<string> = new Set([
  'you', 'thank you', 'thanks', 'thank you very much', 'thanks for watching', 'thank you for watching', 'bye', 'bye bye',
  'so', 'uh', 'um', 'hmm', 'mm', 'oh', 'ah', 'the', 'i', 'music', 'applause', 'silence', 'subtitles by the amara org community',
  'grazie', 'grazie mille', 'grazie a tutti', 'ciao', 'sottotitoli creati dalla comunita amara org', 'sottotitoli e revisione a cura di qtss',
]);
/**
 * What speech-to-text writes for a noise or a mumble that is longer than a
 * word: the sign-off of a video, or a subtitle credit, in whatever language it
 * guesses. These are never an instruction at any length. Seen on the owner's
 * machine on 13 November 2026: 0.9 s of sound came back as a Finnish "thanks
 * for watching the video, and have a good afternoon" and was run as an ask.
 * Compared with the line in lower case, without accents or punctuation, from
 * its first word. It is a list of the known ones, not a way to know: a line it
 * does not hold still gets through, and the words are on the notch for a
 * moment before they run.
 */
export const NOTCH_TALK_SIGN_OFF: readonly RegExp[] = [
  /^(thanks?( you)?( so much| very much)?|thank you all) for (watching|listening|viewing|tuning in)\b/,
  /^(please )?(like and )?subscribe\b/,
  /\bamara org\b/, /^(subtitles?|captions?) (by|made by|created by|provided by)\b/,
  /^sottotitoli\b/, /^sous titres\b/, /^untertitel\b/, /^subtitulos\b/, /^legendas\b/, /^napisy\b/, /^ondertitel/,
  /^kiitos (kun|etta) katso/, /^tack for att (ni|du) titta/, /^takk for at (du|dere) (sa|så) /, /^tak fordi (du|i) (sa|så) /,
  /^merci d avoir regarde/, /^gracias por (ver|mirar)\b/, /^obrigad[oa] por assistir/, /^grazie per (aver guardato|la visione|l attenzione)/,
  /^(vielen )?dank(e)? furs zuschauen/, /^bedankt voor het kijken/, /^dziekuje za ogladanie/, /^dekuji za (pozornost|sledovani)/,
  // (The Japanese one is written as the line reads once its marks are off, like every line here.)
  /^спасибо за просмотр/, /^дякую за перегляд/, /^こ視聴ありかとうこさいました/, /^시청해 ?주셔서 감사합니다/, /^(谢谢|感谢)(观看|收看)/, /^字幕/,
];

/** A line as the sign-off list reads it: lower case, accents off, punctuation as spaces. */
export function notchTalkPlain(said: string): string {
  return said.normalize('NFD').replace(/\p{M}+/gu, '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

/** Whether a line is one of those sign-offs or credits. */
export function notchTalkSignOff(said: string): boolean {
  const plain = notchTalkPlain(said);
  return plain !== '' && NOTCH_TALK_SIGN_OFF.some((pattern) => pattern.test(plain));
}

/** How long a transcription may take before it counts as failed. */
export const NOTCH_STT_TIMEOUT_MS = 20_000;

export interface NotchTalkPort {
  onEvent(listener: (sidecarId: string, event: { event_type: string; payload: unknown; binary?: unknown }) => void): void;
  /** A desktop app's connection ended. */
  onSidecarDisconnected?(listener: (sidecarId: string) => void): void;
}

/**
 * The longest a recording can stay open in the brain's eyes. The desktop app
 * closes one itself at 60 seconds; if its word never arrives (the connection
 * went), the line must not stay listening for ever.
 */
export const NOTCH_TALK_OPEN_MS = 70_000;

export interface NotchTalkDeps {
  asks: Pick<NotchAsks, 'listen' | 'released' | 'words' | 'nothing' | 'dropped' | 'tell'>;
  /** Speech-to-text as it is set up now, or null when it is not. */
  stt(): { transcribe(audio: Buffer): Promise<string> } | null;
  sttTimeoutMs?: number;
  /** How long a recording may stay open with no end. For tests. */
  openMs?: number;
  /**
   * Looking at a thing (./look.ts) is done with the same keys held, so the
   * microphone is open while a line is drawn. A hold in which something was
   * circled and nothing was said is not a miss: the look answers by itself.
   * One in which something was said is a question about what was circled, and
   * the words carry it.
   */
  look?: NotchTalkLook;
  /**
   * The files that were dropped on the notch and wait for their question
   * (./drop.ts), handed over: what is said while they wait is about them.
   * Asked only once words are in. After it nothing waits.
   */
  held?: () => NotchAskFile[];
  now?: () => number;
  log?: (line: string) => void;
}

/** What talking needs of the look. */
export interface NotchTalkLook {
  /** Whether a look was begun on that desktop app since a moment, and has not had its say. */
  during(sidecarId: string, since: number): boolean;
  /** Nothing was said with it: it answers by itself. */
  alone(sidecarId: string): void;
  /** Something was said with it: the files that go with the words, or null when the look never came. */
  files(sidecarId: string): Promise<NotchAskFile[] | null>;
}

/**
 * A look made a moment before the keys had become talking belongs to that
 * hold too: a click is quicker than the 150 ms the keys take.
 */
export const NOTCH_TALK_LOOK_BEFORE_MS = 1500;

export interface NotchTalk {
  /**
   * Whether that desktop app's talk keys are held, or were let go a moment
   * ago and what was said is still being made into words. Until the words
   * are in, nobody knows whether anything was said: a look made in the same
   * hold must wait for them, and not answer by itself in between.
   */
  open(sidecarId: string): boolean;
  /**
   * For the hand test and the end-to-end run: goes through everything after
   * the microphone as if `words` had just been transcribed. Null is a
   * recording in which nothing was caught.
   */
  pretend(words: string | null): void;
  /**
   * Stops hearing the desktop apps: what they say of the keys is let go from here, the limits that wait for a
   * recording's end and the steps of `pretend` are cleared, and what was still being made into words is dropped
   * when it comes back. Nothing reaches the asks after it.
   */
  stop(): void;
}

/** Raw 16-bit PCM in the smallest WAV there is, which is what the providers take. */
export function pcmToWav(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

const REFUSALS: Record<string, string> = {
  muted: 'The microphone is muted. Unmute it from the tray icon, then hold the keys again.',
  busy: `The microphone is already in use by ${NOTCH_NAME}. Try again in a moment.`,
  none: 'This desktop app has no microphone path. Type instead.',
  permission: 'Allow the microphone in the window that just opened, then hold the keys again.',
  denied: `The microphone is switched off for ${NOTCH_NAME}. Switch it on in System Settings, Privacy & Security, Microphone, then hold the keys again.`,
};

export function attachNotchTalk(port: NotchTalkPort, deps: NotchTalkDeps): NotchTalk {
  const log = deps.log ?? ((line: string) => console.log(line));
  const timeoutMs = deps.sttTimeoutMs ?? NOTCH_STT_TIMEOUT_MS;
  const now = deps.now ?? (() => Date.now());
  /** The recordings whose microphone is open now, by desktop app. */
  const open = new Map<string, string>();
  /** Stopped with the notch: the port has no way to take a listener back, so each listener asks this first. */
  let stopped = false;
  /** The timers of `pretend`, cleared at stop. */
  const pretending = new Set<ReturnType<typeof setTimeout>>();
  /** When each recording was opened, by its key, for as long as it matters: until its words are in. */
  const since = new Map<string, number>();
  const limits = new Map<string, ReturnType<typeof setTimeout>>();
  /**
   * The recordings that have ended and are being made into words, with the
   * desktop app each came from. The owner circled a figure and asked about it
   * with the keys still held (15 November 2026): what was circled reached
   * here while the words were with the speech-to-text service, no recording
   * was open any more, and the look answered by itself. The question that was
   * spoken then ran without it.
   */
  const making = new Map<string, string>();
  /** Whether something was looked at during the hold that made this recording. */
  const looked = (sidecarId: string, talkKey: string): boolean =>
    !!deps.look && deps.look.during(sidecarId, (since.get(talkKey) ?? now()) - NOTCH_TALK_LOOK_BEFORE_MS);
  /** Nothing was said. With a look made in the same hold that is not a miss: the line leaves, and the look answers. */
  const nothing = (sidecarId: string, talkKey: string, why: Parameters<NotchAsks['nothing']>[1]): void => {
    const withLook = looked(sidecarId, talkKey);
    since.delete(talkKey);
    if (withLook && (why === 'silence' || why === 'too_little')) {
      deps.asks.dropped(talkKey);
      deps.look!.alone(sidecarId);
      return;
    }
    deps.asks.nothing(talkKey, why);
    // The words were lost, not absent: the look still has its one line.
    if (withLook) deps.look!.alone(sidecarId);
  };
  /** Something was said. With a look made in the same hold, it is a question about that. */
  const heard = async (sidecarId: string, talkKey: string, said: string, cut: boolean): Promise<void> => {
    const withLook = looked(sidecarId, talkKey);
    since.delete(talkKey);
    let seen: NotchAskFile[] = [];
    if (withLook) {
      try { seen = (await deps.look!.files(sidecarId)) ?? []; } catch { seen = []; }
    }
    // Stopped while the look's files were fetched: the dropped files stay where they are, and nothing is asked.
    if (stopped) return;
    let dropped: NotchAskFile[] = [];
    try { dropped = deps.held?.() ?? []; } catch { dropped = []; }
    // The files that were handed over first: they were given on purpose. Then as much of the look as a turn may carry.
    const files = [...dropped, ...seen].slice(0, ATTACHMENT_LIMITS.perTurn);
    deps.asks.words(talkKey, said, { ...(cut ? { cut: true } : {}), ...(files.length ? { files } : {}) });
  };
  const closed = (sidecarId: string): void => {
    const limit = limits.get(sidecarId);
    if (limit) clearTimeout(limit);
    limits.delete(sidecarId);
    open.delete(sidecarId);
  };
  /** The microphone behind an open recording is gone: the recording is thrown away, and the line leaves. */
  const lost = (sidecarId: string, why: string): void => {
    const talkKey = open.get(sidecarId);
    if (!talkKey) return;
    closed(sidecarId);
    log(`[notch] a recording was dropped: ${why}`);
    deps.asks.dropped(talkKey);
    if (looked(sidecarId, talkKey)) deps.look!.alone(sidecarId);
    since.delete(talkKey);
  };
  port.onSidecarDisconnected?.((sidecarId) => { if (!stopped) lost(sidecarId, 'its desktop app disconnected'); });
  const key = (sidecarId: string, talkId: string): string => `${sidecarId}:${talkId}`;

  /** Whether what came back is one of the lines written for audio with no words in it. */
  const filler = (said: string): boolean =>
    NOTCH_TALK_FILLER.has(said.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim());

  async function transcribe(sidecarId: string, talkKey: string, pcm: Buffer, sampleRate: number, voicedMs: number, cut = false): Promise<void> {
    const provider = deps.stt();
    if (!provider) { nothing(sidecarId, talkKey, 'no_stt'); return; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    making.set(talkKey, sidecarId);
    try {
      const words = await Promise.race([
        provider.transcribe(pcmToWav(pcm, sampleRate)),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer in ${timeoutMs} ms`)), timeoutMs); }),
      ]);
      // Stopped while it was being made into words: what was said is dropped, and nothing more is asked.
      if (stopped) return;
      const said = (words ?? '').trim();
      // The length, never the words: a log is not the place for what was said.
      log(`[notch] a recording was made into ${said.length} characters`);
      if (!hasSpokenContent(said) || notchTalkSignOff(said) || (voicedMs < NOTCH_TALK_SHORT_MS && filler(said))) nothing(sidecarId, talkKey, 'silence');
      else await heard(sidecarId, talkKey, said, cut);
    } catch (error) {
      if (stopped) return;
      log(`[notch] a recording could not be made into words: ${error instanceof Error ? error.message : String(error)}`);
      nothing(sidecarId, talkKey, 'failed');
    } finally {
      if (timer) clearTimeout(timer);
      making.delete(talkKey);
    }
  }

  port.onEvent((sidecarId, event) => {
    if (stopped || event.event_type !== NOTCH_TALK_EVENT) return;
    const payload = (typeof event.payload === 'object' && event.payload !== null ? event.payload : {}) as Record<string, unknown>;
    const phase = payload.phase;
    if (phase === 'refused') {
      const reason = typeof payload.reason === 'string' ? payload.reason : '';
      log(`[notch] the microphone was not opened: ${reason || 'no reason given'}`);
      deps.asks.tell([REFUSALS[reason] ?? 'I could not open the microphone.'], 'careful');
      return;
    }
    const talkId = typeof payload.talk_id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(payload.talk_id) ? payload.talk_id : null;
    if (!talkId) return;
    const talkKey = key(sidecarId, talkId);
    if (phase === 'start') {
      // One microphone per desktop app: a start means whatever was open there is over.
      const before = open.get(sidecarId);
      if (before && before !== talkKey) deps.asks.dropped(before);
      closed(sidecarId);
      open.set(sidecarId, talkKey);
      since.set(talkKey, now());
      const limit = setTimeout(() => { if (open.get(sidecarId) === talkKey) lost(sidecarId, 'no end arrived for it'); }, deps.openMs ?? NOTCH_TALK_OPEN_MS);
      (limit as { unref?: () => void }).unref?.();
      limits.set(sidecarId, limit);
      deps.asks.listen(talkKey);
      return;
    }
    // Only the recording that is open on that desktop app can end or be cancelled.
    if (open.get(sidecarId) !== talkKey) return;
    closed(sidecarId);
    if (phase === 'cancelled') {
      // A slip of the keys, or Esc on a line that was being drawn (then the
      // look is gone too). What was circled before the slip still has its line.
      deps.asks.dropped(talkKey);
      if (looked(sidecarId, talkKey)) deps.look!.alone(sidecarId);
      since.delete(talkKey);
      return;
    }
    if (phase !== 'end') { since.delete(talkKey); return; }
    // Turned away while the keys were still held: its sound is dropped here,
    // and is never sent to be made into words.
    if (!deps.asks.released(talkKey)) {
      if (looked(sidecarId, talkKey)) deps.look!.alone(sidecarId);
      since.delete(talkKey);
      return;
    }
    const voicedMs = Number(payload.voiced_ms ?? 0);
    const binary = event.binary as { type?: string; data?: string } | undefined;
    let pcm = Buffer.alloc(0);
    if (binary?.type === 'inline' && typeof binary.data === 'string') {
      try { pcm = Buffer.from(binary.data, 'base64'); } catch { pcm = Buffer.alloc(0); }
    }
    // What was measured, never what was said. The desktop app's own log has
    // the levels it judged the voice by (sidecar/notch_talk.go).
    log(`[notch] a recording ended: ${Number(payload.duration_ms ?? 0)} ms long, ${voicedMs} ms of voice, ${pcm.length} bytes of sound, ${String(payload.reason ?? 'released')}`);
    // Listening stopped by itself at the limit. The minute that was said is
    // made into words and asked about (asks.ts); it used to be thrown away.
    // A desktop app from before that sends no sound for it: then it is said.
    const cut = payload.reason === 'cap';
    if (cut && pcm.length < 3200) { nothing(sidecarId, talkKey, 'too_long'); return; }
    if (!(voicedMs >= NOTCH_TALK_MIN_VOICED_MS) || pcm.length < 3200) {
      nothing(sidecarId, talkKey, voicedMs > 0 ? 'too_little' : 'silence');
      return;
    }
    const sampleRate = Number(payload.sample_rate ?? 16_000) || 16_000;
    void transcribe(sidecarId, talkKey, pcm, sampleRate, voicedMs, cut);
  });

  let pretended = 0;
  return {
    open: (sidecarId) => open.has(sidecarId) || [...making.values()].includes(sidecarId),
    pretend(words) {
      const talkKey = `pretend:${Date.now().toString(36)}-${++pretended}`;
      if (stopped) return;
      deps.asks.listen(talkKey);
      const later = (ms: number, run: () => void): void => {
        const timer = setTimeout(() => { pretending.delete(timer); if (!stopped) run(); }, ms);
        pretending.add(timer);
      };
      later(700, () => {
        deps.asks.released(talkKey);
        later(250, () => {
          if (words && hasSpokenContent(words)) deps.asks.words(talkKey, words.trim()); else deps.asks.nothing(talkKey, 'silence');
        });
      });
    },
    stop() {
      stopped = true;
      for (const limit of limits.values()) clearTimeout(limit);
      limits.clear();
      open.clear();
      for (const timer of pretending) clearTimeout(timer);
      pretending.clear();
    },
  };
}

/**
 * Talking to the notch with the talk keys held, as a feature of the notch (./feature.ts). What is said while a
 * dropped file waits for its question is about that file: the words take it. Without the asks it is absent.
 * Stopped with the notch: what the desktop apps say of the keys is not heard after it.
 */
export function notchTalkFeature(given: { port: NotchTalkPort; stt: NotchTalkDeps['stt'] } | undefined): NotchFeatureDef<'talk'> {
  return {
    id: 'talk',
    wants: ['asks', 'look', 'drop'],
    make(ctx) {
      const asks = ctx.use('asks');
      if (!given || !asks) return null;
      const api = attachNotchTalk(given.port, { asks, stt: given.stt, look: ctx.use('look') ?? undefined, held: () => ctx.use('drop')?.claim() ?? [], log: ctx.log });
      return { api, stop: () => api.stop() };
    },
  };
}
