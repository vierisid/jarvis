import { useCallback, useEffect, useRef, useState } from "react";

/** Live words come from the browser's own speech recognition, as in the voice room. Where there is none, there is no button. */
const recognizer = () => typeof window === "undefined" ? undefined : window.SpeechRecognition ?? window.webkitSpeechRecognition;
export const canDictate = () => !!recognizer() && typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

const BLOCKED = "Microphone access is off. Allow it in your browser, then try again.";
const FAILURES: Record<string, string> = {
  "not-allowed": BLOCKED, "service-not-allowed": BLOCKED,
  "audio-capture": "No microphone was found.",
  network: "Speech could not be turned into words. Check your connection and try again.",
  "language-not-supported": "Speech recognition does not support your browser's language.",
};
/** Recognition ends by itself after a silence and is started again. This many empty, immediate ends mean it is not working. */
const EMPTY_ENDS = 4;

export interface Dictated { on: boolean; settled: string; interim: string }
const silent: Dictated = { on: false, settled: "", interim: "" };
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
/** Adds spoken words behind what was already written. */
export function withSpoken(draft: string, words: string) {
  return !words ? draft : !draft || /\s$/.test(draft) ? draft + words : `${draft} ${words}`;
}
interface Session { live: boolean; recognition?: SpeechRecognition; stream?: MediaStream; audio?: AudioContext }

/** One dictation at a time. Nothing is written to the draft here: the words are handed over when it ends. */
export function useDictation(failed: (words: string, reason: string) => void) {
  const [state, setState] = useState<Dictated>(silent);
  const heard = useRef<Dictated>(silent), session = useRef<Session | null>(null), analyser = useRef<AnalyserNode | null>(null);
  const report = useRef(failed); report.current = failed;
  const show = (next: Dictated) => { heard.current = next; setState(next); };
  /** Turns the microphone off and returns every word shown so far. */
  const end = useCallback(() => {
    const current = session.current, words = tidy(`${heard.current.settled} ${heard.current.interim}`);
    session.current = null; analyser.current = null;
    if (current) {
      current.live = false;
      try { current.recognition?.abort(); } catch { /* It had already ended. */ }
      current.stream?.getTracks().forEach(track => track.stop());
      void current.audio?.close().catch(() => {});
      show(silent);
    }
    return words;
  }, []);
  const start = useCallback(async () => {
    const Recognition = recognizer();
    if (session.current || !Recognition || !canDictate()) return;
    const mine: Session = { live: true }; session.current = mine;
    show({ on: true, settled: "", interim: "" });
    const fail = (reason: string) => { if (mine.live) report.current(end(), reason); };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mine.live) { stream.getTracks().forEach(track => track.stop()); return; }
      mine.stream = stream;
    } catch (error) {
      fail((error as DOMException)?.name === "NotFoundError" ? FAILURES["audio-capture"]! : BLOCKED); return;
    }
    try {
      // Only drives the moving bars. Words do not depend on it.
      mine.audio = new AudioContext();
      const node = mine.audio.createAnalyser(); node.fftSize = 256;
      mine.audio.createMediaStreamSource(mine.stream).connect(node); analyser.current = node;
    } catch { analyser.current = null; }
    let before = "", empty = 0, began = 0, spoke = false;
    const listen = () => {
      const recognition = new Recognition(); mine.recognition = recognition;
      recognition.continuous = true; recognition.interimResults = true; recognition.lang = navigator.language || "en-US";
      recognition.onresult = event => {
        if (!mine.live) return;
        let settled = "", interim = "";
        for (let index = 0; index < event.results.length; index++) {
          const result = event.results[index]!, text = result[0]?.transcript ?? "";
          if (result.isFinal) settled += ` ${text}`; else interim += ` ${text}`;
        }
        spoke = true;
        show({ on: true, settled: tidy(`${before} ${settled}`), interim: tidy(interim) });
      };
      recognition.onerror = event => { const reason = FAILURES[event.error]; if (reason) fail(reason); };
      recognition.onend = () => {
        if (!mine.live) return;
        empty = spoke || Date.now() - began > 1000 ? 0 : empty + 1; spoke = false;
        if (empty >= EMPTY_ENDS) { fail("Listening stopped. Try again."); return; }
        before = tidy(`${heard.current.settled} ${heard.current.interim}`);
        show({ on: true, settled: before, interim: "" });
        listen();
      };
      began = Date.now();
      try { recognition.start(); } catch { fail("Listening could not start. Try again."); }
    };
    listen();
  }, [end]);
  useEffect(() => () => { end(); }, [end]);
  return { ...state, start, end, analyser };
}
