import React, { useEffect, useLayoutEffect, useRef } from "react";
import { Check, Mic, X } from "lucide-react";
import { BriefTooltip } from "../../components/controls";
import "./dictation.css";

const BARS = 14, STEP_MS = 70;

/** The voice as moving bars: the newest level enters at the right and travels left. */
function Bars({ analyser, reduced }: { analyser: React.RefObject<AnalyserNode | null>; reduced: boolean }) {
  const bars = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const levels = Array<number>(BARS).fill(0), samples = new Uint8Array(256);
    const timer = window.setInterval(() => {
      let loud = 0;
      if (analyser.current) {
        analyser.current.getByteTimeDomainData(samples);
        for (const sample of samples) loud += ((sample - 128) / 128) ** 2;
        loud = Math.min(1, Math.sqrt(loud / samples.length) * 5);
      }
      // With reduced motion every bar shows the same level, so nothing travels.
      if (reduced) levels.fill(loud); else { levels.shift(); levels.push(loud); }
      const nodes = bars.current?.children;
      if (nodes) for (let index = 0; index < BARS; index++) (nodes[index] as HTMLElement).style.transform = `scaleY(${Math.max(.14, levels[index]!)})`;
    }, reduced ? 250 : STEP_MS);
    return () => window.clearInterval(timer);
  }, [analyser, reduced]);
  return <span ref={bars} className="brief-dictation-bars" aria-hidden="true">{Array.from({ length: BARS }, (_, index) => <i key={index} />)}</span>;
}

/** Beside send: a microphone that opens into bars, discard and keep. */
export function DictationControl({ on, analyser, reduced, disabled, start, discard, keep }: {
  on: boolean; analyser: React.RefObject<AnalyserNode | null>; reduced: boolean; disabled: boolean; start(): void; discard(): void; keep(): void;
}) {
  return <div className="brief-dictation" data-on={on}>
    {on ? <div className="brief-dictation-pill" role="group" aria-label="Dictation">
      <span className="brief-dictation-said" role="status">Listening</span>
      <Bars analyser={analyser} reduced={reduced} />
      <button type="button" aria-label="Discard what I said" onClick={discard}><X size={16} strokeWidth={1.65} aria-hidden="true" /></button>
      <button type="button" data-kind="keep" aria-label="Keep what I said" onClick={keep}><Check size={14} strokeWidth={2.2} aria-hidden="true" /></button>
    </div> : <BriefTooltip label="Speak">
      <button type="button" className="brief-dictation-mic" aria-label="Speak" aria-disabled={disabled} onClick={() => { if (!disabled) start(); }}>
        <Mic size={16} strokeWidth={1.65} aria-hidden="true" /></button>
    </BriefTooltip>}
  </div>;
}

/** What will be in the message, drawn over the text field while listening: settled words in ink, the newest still grey. */
export function DictatedText({ draft, settled, interim }: { draft: string; settled: string; interim: string }) {
  const view = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (view.current) view.current.scrollTop = view.current.scrollHeight; });
  const words = [...settled.split(" ").map(text => ({ text, sure: true })), ...interim.split(" ").map(text => ({ text, sure: false }))].filter(word => word.text);
  return <div ref={view} className="brief-dictation-text" aria-hidden="true">
    {draft}{draft && !/\s$/.test(draft) && words.length > 0 && " "}
    {words.map((word, index) => <React.Fragment key={index}><span data-sure={word.sure}>{word.text}</span>{" "}</React.Fragment>)}
    <i className="brief-dictation-caret" />{!draft && !words.length && <span data-sure="false">Listening…</span>}
  </div>;
}
