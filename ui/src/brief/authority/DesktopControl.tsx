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
      setNote(result.ok ? (on ? "" : "Off. Pillow cannot see or use your apps. Browser tools keep working.") : `That did not work: ${result.message}`);
    } finally {
      setBusy(false);
    }
  };
  return <div>
    <div className="brief-row">
      <div className="brief-row-copy">
        <h3 className="brief-row-title">Use this computer</h3>
        <p className="brief-row-sub" role="status" aria-live="polite">{data.desktop === null ? "This setting could not be read."
          : note || "Pillow can see the screen, and click and type in your apps."}</p>
      </div>
      <BriefSwitch label="Use this computer" checked={data.desktop === true} disabled={busy || data.desktop === null}
        onCheckedChange={on => void set(on)} />
    </div>
  </div>;
}

/** The live row. */
export function DesktopControl() {
  const data = useSettingsData();
  return <DesktopControlView data={{
    desktop: data.rootCfg?.desktop ? data.rootCfg.desktop.enabled : null,
    setDesktop: data.setDesktopEnabled,
  }} />;
}
