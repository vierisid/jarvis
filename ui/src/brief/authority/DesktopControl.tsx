import React, { useState } from "react";
import { BriefSwitch } from "../components/controls";
import { useSettingsData } from "../../v2/rooms/settings/useSettingsData";

type Result = { ok: boolean; message: string };
/** What the row reads and does. The live page fills it from the setting the old General screen already used. */
export interface DesktopControlData {
  /** Null while the setting cannot be read. */
  desktop: boolean | null;
  setDesktop(on: boolean): Promise<Result>;
}

/** Whether Pillow may see and use this computer at all. Saved as it is switched. */
export function DesktopControlView({ data }: { data: DesktopControlData }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const set = async (on: boolean) => {
    setBusy(true);
    try {
      const result = await data.setDesktop(on);
      setNote(result.ok ? (on ? "Desktop control is on." : "Desktop control is off.") : `That did not work: ${result.message}`);
    } finally {
      setBusy(false);
    }
  };
  return <section className="brief-group" aria-labelledby="authority-computer-heading">
    <h2 className="brief-group-label" id="authority-computer-heading">This computer</h2>
    <div className="brief-list">
      <div className="brief-row">
        <div className="brief-row-copy">
          <h3 className="brief-row-title">Desktop control</h3>
          <p className="brief-row-sub">{data.desktop === null ? "This setting could not be read."
            : "Pillow can see the screen, use the clipboard, and click and type in your apps. Off stops all of that; browser tools keep working."}</p>
        </div>
        <BriefSwitch label="Desktop control" checked={data.desktop === true} disabled={busy || data.desktop === null}
          onCheckedChange={on => void set(on)} />
      </div>
    </div>
    <p className="brief-page-note" role="status" aria-live="polite">{note}</p>
  </section>;
}

/** The live row. */
export function DesktopControl() {
  const data = useSettingsData();
  return <DesktopControlView data={{
    desktop: data.rootCfg?.desktop ? data.rootCfg.desktop.enabled : null,
    setDesktop: data.setDesktopEnabled,
  }} />;
}
