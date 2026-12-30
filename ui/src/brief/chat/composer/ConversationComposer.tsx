import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { BriefTooltip } from "../../components/controls";
import { useBriefMotion, useBriefReducedMotion } from "../../motion";
import { composerAvailability, draftError, prefillSuggestion, type ComposerBinding, type ComposerSuggestion } from "./model";
import { SendPebble } from "./SendPebble";
import { AiSettingsLink } from "../../components/AiSettingsLink";
import { AI_PROVIDER_NEEDED_MESSAGE } from "../../../../../src/brief/ai-provider-needed";
import { DictatedText, DictationControl } from "../dictation/Dictation";
import { canDictate, useDictation, withSpoken } from "../dictation/useDictation";
import "./composer.css";

interface Props {
  mode: "live" | "preview";
  binding?: ComposerBinding;
  suggestions?: readonly ComposerSuggestion[];
  label?: string;
  placeholder?: string;
  reducedMotion?: boolean;
  /** D-14 supplies its 44px attachment entry; no upload or menu is invented here. */
  /** Null leaves the place out, for a box that takes only words. */
  attachmentControl?: React.ReactNode;
  /** Optional workflow ingredients, distinct from conversation attachments. */
  ingredients?: React.ReactNode;
  /** Shared writing controls can also prepare a workflow without a chat turn. */
  sendingLabel?: string;
  suggestionsLabel?: string;
  sendUnavailableReason?: string;
  /** Offers the microphone while true. Turning false ends a dictation and keeps its words, so nothing listens out of sight. */
  dictation?: boolean;
}
export function ConversationComposer(props: Props) {
  const availability = composerAvailability(props.mode, props.binding);
  if (availability !== "ready") return <div className="brief-composer-unavailable" role="status" data-composer-mode={availability}>
    {availability === "empty" ? "Open a conversation to write." : availability === "loading" ? "Loading conversation…"
      : availability === "legacy" ? "Use the current chat to continue." : "Writing is unavailable."}
  </div>;
  return <ScopedComposer key={JSON.stringify([props.binding!.scopeId, props.binding!.conversationId])} {...props} binding={props.binding!} />;
}

function ScopedComposer({ binding, suggestions = [], label = "Message Pillow", placeholder = "Message Pillow", reducedMotion, attachmentControl, ingredients, sendingLabel = "Sending…", suggestionsLabel = "Message suggestions", sendUnavailableReason, dictation = false }: Props & { binding: ComposerBinding }) {
  const id = useId(), input = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false), compositionEnded = useRef(-Infinity);
  const lock = useRef(false), mounted = useRef(true);
  const actionEpoch = useRef(0);
  const [pending, setPending] = useState<"send" | "cancel" | null>(null), [error, setError] = useState<string | null>(null);
  const [stopIntent, setStopIntent] = useState<{ turnKey: string; ownerError: string | null } | null>(null);
  const [inputHeight, setInputHeight] = useState(38);
  const chips = useRef<HTMLDivElement>(null);
  const [chipHeight, setChipHeight] = useState(0);
  const reduced = useBriefReducedMotion(reducedMotion);
  const surface = useBriefMotion<HTMLDivElement>({ height: inputHeight + chipHeight + 16 }, { kind: "selection", active: true, reduced });
  const speech = useDictation((words, reason) => { keep(words); setError(reason); });
  const speakable = dictation && canDictate();
  // While listening, the field shows the draft with the spoken words behind it. The draft itself changes only when they are kept.
  const draft = speech.on ? withSpoken(binding.draft, `${speech.settled} ${speech.interim}`.trim()) : binding.draft;
  const invalid = draftError(draft, binding.maxBytes);
  const working = !!binding.turn;
  const turnKey = binding.turn ? JSON.stringify([binding.turn.conversationId, binding.turn.turnId, binding.turn.requestId]) : null;
  const stopping = !!stopIntent && stopIntent.turnKey === turnKey && binding.connected && (!binding.error || stopIntent.ownerError === binding.error);
  // Mirrors client.send: text or attachments, and every attachment ready.
  const files = binding.attachments ?? { count: 0, ready: true };
  const notReady = !working && files.count > 0 && !files.ready;
  const disabled = !!sendUnavailableReason || !binding.connected || binding.metadataPending || !!pending || (!working && ((!draft.trim() && !files.count) || !!invalid || notReady));
  const status = sendUnavailableReason || error || invalid || (!binding.connected ? "Reconnecting… Your draft is kept." : stopping ? "Stopping response…"
    : pending === "send" || binding.pendingAcceptance ? sendingLabel : binding.error
    ?? (notReady ? "Attachments must finish before sending." : null));

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useLayoutEffect(() => {
    if (!stopIntent) return;
    if (stopping) {
      // The adapter dismisses the old owner error on retry. Observe that clear
      // so a later failure with the same message is still a new failure.
      if (stopIntent.ownerError && !binding.error) setStopIntent({ ...stopIntent, ownerError: null });
      return;
    }
    // Dispatch completion is not a terminal event. Retire only this turn's intent
    // on owner state/error or disconnection; ignore any late dispatch callback.
    actionEpoch.current++; lock.current = false;
    setPending(null); setStopIntent(null);
  }, [stopIntent, stopping, binding.error]);
  useLayoutEffect(() => {
    const element = input.current!;
    const measure = () => {
      const scroll = element.scrollTop;
      element.style.height = "0px";
      const next = Math.min(92, Math.max(38, element.scrollHeight));
      // CSS follows the animated surface, keeping the text viewport inside it
      // on every frame. Only measurement temporarily overrides that height.
      element.style.height = "";
      element.scrollTop = scroll;
      setInputHeight(next);
    };
    measure();
    // Width changes can wrap the same draft. Ignore height-only observations.
    let width = element.clientWidth;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      if (element.clientWidth !== width) { width = element.clientWidth; measure(); }
    });
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [draft]);

  useLayoutEffect(() => {
    const node = chips.current;
    if (!node) { setChipHeight(0); return; }
    const measure = () => setChipHeight(node.getBoundingClientRect().height);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [!!ingredients]);

  function edit(text: string) {
    try { binding.actions.setDraft(text); setError(null); }
    catch { setError("Your draft could not be saved. Try again."); }
  }
  function keep(words: string) { if (words) edit(withSpoken(binding.draft, words)); }
  function finishSpeaking() {
    keep(speech.end());
    requestAnimationFrame(() => { const element = input.current; element?.focus({ preventScroll: true }); element?.setSelectionRange(element.value.length, element.value.length); });
  }
  // Leaving this chat, or closing it, ends the dictation. Its words stay in the draft they were spoken into.
  const leave = useRef(() => {}); leave.current = () => { if (speech.on) keep(speech.end()); };
  useEffect(() => { if (!dictation) leave.current(); }, [dictation]);
  useLayoutEffect(() => () => leave.current(), []);
  async function act(kind: "send" | "cancel") {
    if (lock.current || disabled || (kind === "send" && (working || composing.current || performance.now() - compositionEnded.current < 32))) return;
    if (kind === "cancel" && !working) return;
    const epoch = ++actionEpoch.current;
    lock.current = true; setPending(kind); setError(null);
    if (kind === "cancel") setStopIntent({ turnKey: turnKey!, ownerError: binding.error });
    try {
      if (kind === "send" && speech.on) { speech.end(); binding.actions.setDraft(draft); }
      if (kind === "send") await binding.actions.send(draft);
      else await binding.actions.cancel();
      // Only the owner clears an accepted matching draft. Never clear it on dispatch.
    } catch {
      if (mounted.current && actionEpoch.current === epoch) {
        if (kind === "cancel") setStopIntent(null);
        setError(kind === "send" ? "Could not send. Your draft is still here." : "Could not stop the response. Try again.");
      }
    } finally {
      if (mounted.current && actionEpoch.current === epoch) { lock.current = false; setPending(null); }
    }
  }
  function suggest(text: string) {
    if (composing.current || binding.metadataPending) return;
    edit(prefillSuggestion(binding.draft, text));
    input.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      const element = input.current;
      if (element) { element.setSelectionRange(element.value.length, element.value.length); element.scrollTop = element.scrollHeight; }
    });
  }
  return <div className="brief-composer" data-composer-mode="ready" data-reduced-motion={reduced} data-conversation-id={binding.conversationId}>
    <div className="brief-composer-status" id={`${id}-status`} role="status">{status || ""}{status === AI_PROVIDER_NEEDED_MESSAGE && <> <AiSettingsLink /></>}</div>
    {!!suggestions.length && <div className="brief-composer-suggestions" aria-label={suggestionsLabel}>
      {suggestions.map(suggestion => <button type="button" key={suggestion.id} aria-disabled={binding.metadataPending}
        onPointerDown={event => event.preventDefault()} onClick={() => suggest(suggestion.text)}>{suggestion.label}</button>)}
    </div>}
    <div ref={surface} className="brief-composer-surface" data-words-only={attachmentControl === null || undefined} data-invalid={!!invalid} data-dictation={speech.on ? "on" : speakable ? "ready" : undefined} style={{"--brief-input-height":`${inputHeight}px`} as React.CSSProperties}>
      {attachmentControl !== null && <div className="brief-composer-attachment">{attachmentControl ?? <BriefTooltip label="Attachments unavailable">
        <button type="button" aria-label="Add attachment" aria-disabled="true"><Plus size={20} aria-hidden="true" /></button>
      </BriefTooltip>}</div>}
      <textarea ref={input} id={id} aria-label={label} placeholder={placeholder} value={draft} rows={1} readOnly={speech.on}
        aria-describedby={`${id}-status`} aria-invalid={!!invalid} data-pebble-focus
        onChange={event => edit(event.target.value)}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; compositionEnded.current = performance.now(); }}
        onKeyDown={event => {
          if (speech.on && (event.key === "Escape" || event.key === "Enter")) {
            event.preventDefault(); if (event.key === "Enter") finishSpeaking(); else speech.end();
            return;
          }
          if (event.key !== "Enter" || event.shiftKey || event.altKey || composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || performance.now() - compositionEnded.current < 32) return;
          event.preventDefault(); if (!event.repeat) void act("send");
        }} />
      {ingredients && <div className="brief-composer-ingredient-reveal"><div ref={chips} className="brief-composer-ingredients">{ingredients}</div></div>}
      {speech.on && <DictatedText draft={binding.draft} settled={speech.settled} interim={speech.interim} />}
      {speakable && <DictationControl on={speech.on} analyser={speech.analyser} reduced={reduced} disabled={binding.metadataPending}
        start={() => { setError(null); void speech.start(); input.current?.focus({ preventScroll: true }); }}
        discard={() => { speech.end(); input.current?.focus({ preventScroll: true }); }} keep={finishSpeaking} />}
      <div className="brief-composer-send-target"><SendPebble disabled={disabled} stopping={stopping} working={working} sending={pending === "send" || !!binding.pendingAcceptance}
        reducedMotion={reduced} onClick={() => void act(working ? "cancel" : "send")} /></div>
    </div>
  </div>;
}
