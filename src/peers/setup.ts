/**
 * The engine, held for the brain, in managed mode.
 *
 * Talking to other people's Jarvises is a feature of hosted Jarvis only:
 * hosting writes a `usejarvis_collab` block in the system config, keeps the
 * team in its dashboard, and signs this brain in (./managed.ts). Nothing is
 * made, joined, hosted or downloaded here.
 *
 * This file holds the one engine there is (./engine.ts): the one that comes
 * with Jarvis (./connector/), or the one the block names. It is started after
 * the brain is up, and started anew with a new device when hosting says the
 * old one was revoked or replaced.
 */
import { existsSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { PeerEngine } from './engine.ts';
import type { EngineState } from './engine.ts';
import { engineDataDir } from './engine-process.ts';
import type { PeerEngineLike, PeerLink } from './link.ts';
import { ManagedPeers, managedEnginePins } from './managed.ts';
import type { ManagedCollab, ManagedPeersOptions } from './managed.ts';

/** The engine as this file holds it. ./engine.ts is it; a test passes its own. */
export interface SetupEngine extends PeerEngineLike {
  start(): void;
  stop(): void;
}

export interface PeerSetupOptions {
  brainDataDir: string;
  link: PeerLink;
  /** The engine that comes with Jarvis (./engine-process.ts, bundledEnginePath). Used unless the block names another. */
  bundled?: string | null;
  /**
   * The `usejarvis_collab` block as it was at the brain's start (the engine's
   * place and its relays), and as it stands now (its secrets and addresses,
   * which may be rotated).
   */
  managed: { at: ManagedCollab; now: () => ManagedCollab | null; more?: Partial<Omit<ManagedPeersOptions, 'link' | 'config'>> };
  env?: Record<string, string | undefined>;
  log?: (line: string) => void;
  /** For tests: another way to make the engine. */
  makeEngine?: (path: string, env: Record<string, string | undefined>, pinned?: Record<string, string>) => SetupEngine;
}

export class PeerSetup {
  private engine: SetupEngine | null = null;
  private readonly log: (line: string) => void;
  /** Managed mode's sign-in and roster (./managed.ts). */
  private readonly managedPeers: ManagedPeers;

  constructor(private readonly options: PeerSetupOptions) {
    this.log = options.log ?? (() => { /* quiet */ });
    const managed = options.managed;
    this.managedPeers = new ManagedPeers({ link: options.link, config: managed.now, log: this.log, newDevice: () => this.newDevice(), ...(managed.more ?? {}) });
    options.link.manage();
  }

  /** The engine hosting named, when it named one; else the one that comes with Jarvis. Never a download. */
  private path(): string | null {
    return this.options.managed.at.enginePath ?? this.options.bundled ?? null;
  }

  /**
   * Hosting says the engine's device was revoked or replaced. The engine is
   * stopped, its folder set aside as `engine.retired-<time>` (one such copy
   * is kept: an older one is removed), and it is started again, so that it
   * makes a new device key and id. False when the folder could not be set
   * aside; the engine is started again either way.
   */
  async newDevice(): Promise<boolean> {
    this.engine?.stop();
    this.engine = null;
    const folder = engineDataDir(this.options.brainDataDir);
    let done = true;
    try {
      const parent = dirname(folder);
      const prefix = `${basename(folder)}.retired-`;
      for (const old of existsSync(parent) ? readdirSync(parent) : []) {
        if (old.startsWith(prefix)) rmSync(join(parent, old), { recursive: true, force: true });
      }
      if (existsSync(folder)) renameSync(folder, `${folder}.retired-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    } catch {
      this.log('[peers] the engine\'s folder could not be set aside');
      done = false;
    }
    const path = this.path();
    if (path) this.startEngine(path);
    return done;
  }

  /** Hosting rang: the team changed. */
  async ring(): Promise<void> { await this.managedPeers.ring(); }

  /** With the brain: the engine, when there is one, and the sign-in. */
  start(): void {
    const path = this.path();
    if (path) this.startEngine(path);
    this.managedPeers.start();
  }

  /** With the brain's end: the engine is told to leave, and is not waited for. */
  stop(): void {
    this.managedPeers.stop();
    this.engine?.stop();
    this.engine = null;
  }

  private startEngine(path: string): void {
    this.engine?.stop();
    const { link } = this.options;
    const onState = (state: EngineState): void => { link.engineState(state); };
    // The relays are pinned on every run, over anything the environment says.
    const pinned = managedEnginePins(this.options.managed.at);
    const env = this.options.env ?? process.env;
    this.engine = this.options.makeEngine?.(path, env, pinned) ?? new PeerEngine({
      path, brainDataDir: this.options.brainDataDir, env, log: this.log,
      onDialog: link.dialog, onNotice: link.notice, onState, pinned,
    });
    link.attach(this.engine);
    this.engine.start();
  }
}
