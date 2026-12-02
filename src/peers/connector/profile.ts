// The Jarvis harness profile for the shared collab connector code
// (@collab-mcp/connector-core).
//
// Jarvis facts: the brain starts one `collab-jarvis mcp` process for as long
// as it runs, with an environment it builds name by name (no harness session
// id, no project dir). Every dialog goes to the person on Jarvis's own
// screen; the brain says so with COLLAB_INTERACTIVE=1. It never answers a
// dialog itself, except the sign-in of a deployment that manages its devices
// (control-plane mode), and only for that deployment's own page.

import { type Env, type HarnessProfile, readCollabEnv } from '@collab-mcp/connector-core';

export const HARNESS_ID = 'jarvis';

export const jarvisProfile: HarnessProfile = {
  id: HARNESS_ID,
  texts: {
    name: 'Jarvis',
    headlessReason: 'COLLAB_INTERACTIVE=0',
    fastAcceptAdvice: "If a program answers Jarvis's collab dialogs automatically, the user should stop it.",
    fastAcceptCheck: "check for a program that answers Jarvis's collab dialogs",
  },
  readEnv: (env: Env) => readCollabEnv(env, {}),
};
