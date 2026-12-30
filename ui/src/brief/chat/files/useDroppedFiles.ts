import { useEffect, useRef, useState } from "react";

const carriesFiles = (data: DataTransfer | null) => !!data && [...data.types].includes("Files");
/**
 * Files dropped or pasted anywhere in the window go to the open chat. Without this a file dropped beside
 * the message box would replace the dashboard with the file. True while files are held over the window.
 */
export function useDroppedFiles(active: boolean, add: (files: File[]) => void): boolean {
  const [over, setOver] = useState(false), latest = useRef(add); latest.current = add;
  useEffect(() => {
    if (!active) return;
    let depth = 0;
    const reset = () => { depth = 0; setOver(false); };
    const enter = (event: DragEvent) => { if (!carriesFiles(event.dataTransfer)) return; event.preventDefault(); depth++; setOver(true); };
    const leave = (event: DragEvent) => { if (carriesFiles(event.dataTransfer) && --depth <= 0) reset(); };
    const hold = (event: DragEvent) => { if (!carriesFiles(event.dataTransfer)) return; event.preventDefault(); event.dataTransfer!.dropEffect = "copy"; };
    const drop = (event: DragEvent) => {
      if (!carriesFiles(event.dataTransfer)) return;
      event.preventDefault(); reset();
      const files = [...event.dataTransfer!.files]; if (files.length) latest.current(files);
    };
    // Text that comes with a picture of itself, as from a spreadsheet, stays text.
    const paste = (event: ClipboardEvent) => {
      const files = [...event.clipboardData?.files ?? []];
      if (!files.length || event.clipboardData!.types.includes("text/plain")) return;
      event.preventDefault(); latest.current(files);
    };
    window.addEventListener("dragenter", enter); window.addEventListener("dragleave", leave); window.addEventListener("dragover", hold);
    window.addEventListener("drop", drop); window.addEventListener("paste", paste);
    return () => { reset(); window.removeEventListener("dragenter", enter); window.removeEventListener("dragleave", leave); window.removeEventListener("dragover", hold);
      window.removeEventListener("drop", drop); window.removeEventListener("paste", paste); };
  }, [active]);
  return over;
}
