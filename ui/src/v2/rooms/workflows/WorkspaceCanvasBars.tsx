import React, { useEffect, useRef } from "react";
import { Panel, useNodesInitialized, useReactFlow, useStore, type ReactFlowInstance } from "@xyflow/react";
import { LayoutGrid, Maximize, Minus, Plus, Undo2 } from "lucide-react";
import { BriefButton, BriefIconButton } from "../../../brief/components/controls";

/** Below this a card is hard to read, so a long workflow opens at its start instead of shrinking to fit. */
const READABLE_ZOOM = 0.7;
const MARGIN_X = 48;
const MARGIN_Y = 72;

/** Show the whole workflow when it stays readable, otherwise its first steps. */
export function openingView(
  bounds: { x: number; y: number; width: number; height: number },
  first: { y: number; height: number },
  canvas: { width: number; height: number },
): { x: number; y: number; zoom: number } {
  const fits = Math.min(1, (canvas.width - 2 * MARGIN_X) / bounds.width, (canvas.height - 2 * MARGIN_Y) / bounds.height);
  if (fits >= READABLE_ZOOM) {
    return { zoom: fits, x: canvas.width / 2 - (bounds.x + bounds.width / 2) * fits, y: canvas.height / 2 - (bounds.y + bounds.height / 2) * fits };
  }
  const zoom = 0.85;
  return { zoom, x: MARGIN_X - bounds.x * zoom, y: canvas.height / 2 - (first.y + first.height / 2) * zoom };
}

// The canvas is generic over its node type; only positions and sizes are read here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFlow = ReactFlowInstance<any, any>;

export function showOpeningView(flow: AnyFlow, canvas: HTMLElement | null, duration = 0): void {
  const nodes = flow.getNodes();
  if (!canvas || canvas.clientWidth === 0 || nodes.length === 0) return;
  const first = nodes[0]!;
  void flow.setViewport(openingView(
    flow.getNodesBounds(nodes),
    { y: first.position.y, height: first.measured?.height ?? 0 },
    { width: canvas.clientWidth, height: canvas.clientHeight },
  ), { duration });
}

/** The two floating bars of the workspace canvas: the view at the left, building in the middle. */
export function WorkspaceCanvasBars({ canvas, readOnly, undoLabel, onUndo, onArrange, onAddStep }: {
  canvas: React.RefObject<HTMLElement | null>;
  readOnly: boolean;
  /** What Undo would take back, or null when there is nothing. */
  undoLabel: string | null;
  onUndo: () => void;
  onArrange: () => void;
  onAddStep: (at: { x: number; y: number }) => void;
}): React.ReactElement {
  const flow = useReactFlow();
  const zoom = useStore((state) => state.transform[2]);
  const ready = useNodesInitialized();
  const opened = useRef(false);
  useEffect(() => {
    if (!ready || opened.current) return;
    opened.current = true;
    showOpeningView(flow, canvas.current);
  }, [ready, flow, canvas]);
  return (
    <>
      <Panel position="bottom-left" className="wf-bar wf-bar--view" role="toolbar" aria-label="View">
        <BriefIconButton size="sm" label="Zoom out" icon={<Minus size={16} />} onClick={() => void flow.zoomOut({ duration: 120 })} />
        <button type="button" className="wf-bar__zoom" aria-label={`Zoom ${Math.round(zoom * 100)}%. Set to 100%`} onClick={() => void flow.zoomTo(1, { duration: 120 })}>
          {Math.round(zoom * 100)}%
        </button>
        <BriefIconButton size="sm" label="Zoom in" icon={<Plus size={16} />} onClick={() => void flow.zoomIn({ duration: 120 })} />
        <span className="wf-bar__line" aria-hidden="true" />
        <BriefIconButton size="sm" label="Show everything" icon={<Maximize size={16} />} onClick={() => void flow.fitView({ padding: 0.15, minZoom: 0.2, maxZoom: 1, duration: 200 })} />
        {!readOnly ? <BriefIconButton size="sm" label="Tidy up" icon={<LayoutGrid size={16} />} onClick={onArrange} /> : null}
      </Panel>
      {!readOnly ? (
        <Panel position="bottom-center" className="wf-bar wf-bar--build" role="toolbar" aria-label="Build">
          {undoLabel !== null ? <BriefIconButton label={`Undo: ${undoLabel}`} icon={<Undo2 size={18} />} onClick={onUndo} /> : null}
          <BriefButton variant="primary" icon={<Plus size={16} />} onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            onAddStep({ x: rect.left, y: rect.top });
          }}>Add step</BriefButton>
        </Panel>
      ) : null}
    </>
  );
}
