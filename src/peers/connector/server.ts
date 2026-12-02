// The collab MCP server for Jarvis: the shared server with the Jarvis profile
// and arrival notices. One process per brain.

import {
  type CollabMcpServer,
  createCollabMcpServer,
  type McpServerOptions,
  type StartMcpServerOptions,
  startMcpServer,
} from '@collab-mcp/connector-core';
import { arrivalsExtension } from './arrivals.ts';
import { jarvisProfile } from './profile.ts';

export type JarvisServerOptions = Omit<McpServerOptions, 'profile'>;

function jarvisOptions<T extends JarvisServerOptions>(options: T): T & McpServerOptions {
  return { ...options, profile: jarvisProfile, extensions: [arrivalsExtension, ...(options.extensions ?? [])] };
}

export function createJarvisMcpServer(options: JarvisServerOptions = {}): CollabMcpServer {
  return createCollabMcpServer(jarvisOptions(options));
}

export function startJarvisMcpServer(options: Omit<StartMcpServerOptions, 'profile'> = {}): Promise<CollabMcpServer> {
  return startMcpServer(jarvisOptions(options));
}
