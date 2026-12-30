import React, { useState } from "react";
import type { BriefShellPort } from "../contracts";
import { ConversationComposer } from "../chat/composer/ConversationComposer";
import { WorkflowManagementRoom, type WorkflowManagementBinding } from "./manage-list/WorkflowManagementRoom";
import { WORKFLOW_SUGGESTIONS } from "./create/model";
import "./create/creation.css";

/** What this page needs of Pillow's chat: a place to say what should be built, and whether it can be said now. */
export interface AskPillow { scopeId: string; connected: boolean; ask(text: string): Promise<unknown> }

/** All workflows, and one box to ask Pillow for another. Pillow answers in its own chat, where it builds the workflow. */
export function WorkflowsHome({ shell, workflows, pillow }: { shell: BriefShellPort; workflows: WorkflowManagementBinding; pillow: AskPillow }) {
  const [draft, setDraft] = useState(""), [asking, setAsking] = useState(false), [error, setError] = useState("");
  async function ask(text: string) {
    if (asking || !text.trim()) return;
    setAsking(true); setError("");
    try { await pillow.ask(text); shell.navigate({ room: "today", selection: {} }); }
    catch { setError("Pillow's chat could not be opened. Your words are still here."); setAsking(false); }
  }
  return (
    <div className="brief-page brief-workflow-creation">
      <header className="brief-page-head"><h1>Workflows</h1></header>
      <div className="brief-workflow-main"><WorkflowManagementRoom shell={shell} binding={workflows} embedded /></div>
      <section className="brief-workflow-create-group" aria-label="New workflow">
        <div className="brief-workflow-create-feedback" role="status"><p>{error}</p></div>
        <ConversationComposer mode="live" label="Ask Pillow for a workflow" placeholder="What should Pillow do for you?"
          suggestions={WORKFLOW_SUGGESTIONS} sendingLabel="Opening the chat…" suggestionsLabel="Workflow suggestions" attachmentControl={null}
          binding={{ source: "live", scopeId: pillow.scopeId, conversationId: "new-workflow", mode: "scoped", connected: pillow.connected,
            draft, metadataPending: asking, turn: null, pendingAcceptance: false, error: null, actions: { setDraft, send: ask, cancel: () => {} } }} />
      </section>
    </div>
  );
}
