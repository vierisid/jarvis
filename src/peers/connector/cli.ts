// Command line of `collab-jarvis`: the collab CLI commands. The brain runs
// only reads with it (status, contacts, inbox, tasks, each with --json; see
// ../engine-read.ts). The MCP server (`collab-jarvis mcp`) is started by
// main.ts before this loads. Jarvis has no hooks.

import { createDefaultRegistry, createHookRegistry, type RunCliOptions, runCli } from '@collab-mcp/cli';

export function runConnectorCli(argv: readonly string[], options: Omit<RunCliOptions, 'registry' | 'hooks'> = {}): Promise<number> {
  return runCli(argv, { ...options, registry: createDefaultRegistry(), hooks: createHookRegistry() });
}
