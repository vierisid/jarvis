import React, { useEffect, useRef, useState } from "react";
import { BriefInput } from "../../components/controls";
import type { ProfilePort } from "../profile/model";

const FIELD = "preferred_name";
/** What Pillow calls the person: the one thing about them that is asked here. Everything else it learns stands in Memory.
    Saved when the field is left or Enter is pressed. */
export function YourName({ port }: { port: ProfilePort }) {
  const [saved, setSaved] = useState<{ revision: string; name: string } | null>(null);
  const [name, setName] = useState(""), [note, setNote] = useState("");
  const life = useRef<AbortController | null>(null), busy = useRef(false);
  const read = async (signal: AbortSignal) => {
    const result = await port.read(signal);
    if (signal.aborted || result.state !== "ready") return null;
    const fresh = { revision: result.data.revision, name: result.data.answers[FIELD] ?? "" };
    setSaved(fresh);
    return fresh;
  };
  useEffect(() => {
    const abort = life.current = new AbortController();
    void read(abort.signal).then(fresh => { if (fresh) setName(fresh.name); });
    return () => abort.abort();
  }, [port]);
  if (!saved) return null;
  const save = async () => {
    const next = name.trim(), signal = life.current?.signal;
    if (busy.current || !signal || next === saved.name) return;
    busy.current = true; setNote("");
    try {
      // Pillow may have learned something since the page was opened, so the change is made on what is stored now.
      const now = await read(signal);
      const result = now && await port.save(now.revision, { [FIELD]: next || null }, signal);
      if (signal.aborted) return;
      if (result && result.state === "confirmed") { setSaved({ revision: result.data.revision, name: result.data.answers[FIELD] ?? "" }); setNote("Saved."); }
      else setNote("That was not saved. Try again.");
    } finally { busy.current = false; }
  };
  return <section className="brief-group" aria-labelledby="settings-you-heading">
    <h2 className="brief-group-label" id="settings-you-heading">You</h2>
    <div className="brief-list">
      <div className="brief-row">
        <div className="brief-row-copy">
          <h3 className="brief-row-title">Your name</h3>
          <p className="brief-row-sub" role="status" aria-live="polite">{note || "What Pillow calls you."}</p>
        </div>
        <BriefInput label="Your name" value={name} maxLength={100} placeholder="Not set yet" disabled={!port.canWrite} autoComplete="off"
          onChange={event => { setName(event.target.value); setNote(""); }}
          onBlur={() => void save()} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
      </div>
    </div>
  </section>;
}
