# J.A.R.V.I.S. Configuration System

Type-safe YAML configuration management for Project J.A.R.V.I.S.

## Overview

The configuration system provides:
- **Type-Safe Config**: Full TypeScript types for all configuration options
- **YAML Format**: Human-readable YAML files
- **Deep Merging**: Loaded config merges with defaults for missing values
- **Path Expansion**: Automatic `~` (tilde) expansion for home directory
- **Default Values**: Sensible defaults for all settings

## Configuration File

Default location: `~/.jarvis/config.yaml`

See `config.example.yaml` in the project root for a full example.

## Usage

### Loading Configuration

```typescript
import { loadConfig } from './config/index.ts';

// Load from default location (~/.jarvis/config.yaml)
const config = await loadConfig();

// Load from custom path
const config = await loadConfig('/path/to/config.yaml');

// Config is type-safe
console.log(config.daemon.port);        // number
console.log(config.personality.core_traits);  // string[]
```

### Saving Configuration

There is intentionally **no `saveConfig`**. `config.yaml` is a read-only
SYSTEM config (daemon.*, auth, google, usejarvis_ai) that the brain never
writes; in hosted mode it is root-owned and managed by the hosting server.

### The `usejarvis_ai` block (hosted installs only)

Written exclusively by the hosting provisioner — never by the daemon, the
dashboard, or the user:

```yaml
usejarvis_ai:
  base_url: "https://llm.usejarvis.host/v1"   # quote both values: unquoted
  api_key: "sk-uj-..."                        # scalars parse as non-strings
```

Ownership and semantics:

- **File-authoritative.** The block is re-read on SIGHUP and
  `POST /api/config/reload` (`reloadUsejarvisAiBlock`), so a key rotation
  takes effect without a restart. Removing the block un-hosts the install on
  the next reload/boot; a corrupt file keeps the current in-memory value.
- **File mode.** The block carries a per-account API key: the file should be
  root-owned and not world-readable (`0600`, owner the daemon's service
  account or root with a read grant).
- **Never persisted.** The injected `usejarvis_ai` provider entry is excluded
  from every DB write (`stripSecretsFromProviders`) and the dashboard cannot
  edit or delete it (`saveLLMSettings` refuses the reserved name on hosted
  installs).
- **Malformed values** (non-string `base_url`/`api_key`, e.g. unquoted
  scalars) are warned about and treated as an absent block — the daemon still
  boots.

### The `usejarvis_billing` block (hosted installs only)

Also written exclusively by the hosting control plane, for the Settings ->
Billing page:

```yaml
usejarvis_billing:
  url: https://app.usejarvis.dev/api/billing/instance   # signed POST, https
  instance_id: <uuid>
  secret: <64 hex>                                      # per-instance, derived
  page_url: https://app.usejarvis.dev/billing           # opened by a person
```

- **All four or none** (`daemon/hosted-billing.ts`); a partial block reads as
  billing unavailable.
- **Read-only credential.** The secret signs a read of the owner's billing
  summary and nothing else. Every change is a link to `page_url` with an
  `?action=` (`manage`, `payment-method`, `change-plan`, `cancel`), opened in
  the system browser where the user's own account session authorizes it.
- **Invoices open through `page_url` too.** Each invoice's Invoice and PDF
  buttons open `page_url?invoice=<payment id>&kind=hosted|pdf` (read-only;
  `invoiceLink` in `daemon/hosted-billing.ts`), where the account page fetches
  a fresh link. The summary's stored `invoiceUrl` / `invoicePdfUrl` expire
  about 30 days after the charge, so they are no longer opened.
- **A lifetime plan beside Stripe.** The summary's `stripeBase` and
  `coexistence` say which base is in use (Stripe wins the base; add-ons
  stack). The Billing page warns about paying twice only when a Stripe BASE
  sits beside a lifetime plan on hold: amber while it renews, amber with
  "Update card" when its payment failed (the lifetime plan takes over if it
  lapses), neutral once its end is scheduled (the lifetime plan takes over
  then). Add-ons on a lifetime plan show with their next charge and no
  warning; add-ons with no base at all get a red "need a hosting plan"
  notice. The lifetime plan on hold stays in sight on the plan card. Stop
  renewal needs the account session, so those actions open `page_url`.
- **The top-of-app banner follows.** With a lifetime plan on hold, an ending
  Stripe base shows no "canceled" banner (nothing is lost), and a failed
  Stripe payment never says Pillow stops (the lifetime plan takes over).
- **Older control planes** send neither field: the page keeps the older rule
  (`stripeManageable` alone).
- **File-authoritative** like `usejarvis_ai`: re-read on SIGHUP and
  `POST /api/config/reload` (`reloadUsejarvisBillingBlock`).
- `GET /api/billing` serves the parsed summary and the links to the UI, and
  never the endpoint, instance id or secret.

### The `usejarvis_integrations` block (hosted installs only)

`page_url` is the account page where a person connects a hosted integration
(an https URL without credentials, or it is ignored). Not a secret. Re-read
on SIGHUP and `POST /api/config/reload` (`reloadUsejarvisIntegrationsBlock`).

### The `usejarvis_collab` block (hosted installs only)

Written by the hosting control plane. With the notch on, it turns the peers
feature (docs/peers/README.md, "Managed mode") into managed mode:

```yaml
usejarvis_collab:
  server_url: https://collab.usejarvis.dev                            # the relays
  instance_id: <uuid>
  authorize_url: https://app.usejarvis.dev/api/collab/oauth/authorize # the engine asks to open this
  login_url: https://app.usejarvis.dev/api/collab/instance/authorize  # signed POST, the brain completes the login
  roster_url: https://app.usejarvis.dev/api/collab/instance/roster    # signed POST, the team's names
  secret: <64 hex>                                                    # signs login and roster requests
  doorbell_secret: <64 hex>                                           # verifies POST /api/webhooks/usejarvis/collab
  engine_path: /opt/collab/collab-jarvis                              # optional: another engine than the one that comes with Jarvis
```

- **All of it or none** (`readManagedCollab` in `src/peers/managed.ts`): a
  partial or malformed block is ignored and nothing of the peers runs.
- **File-authoritative**: re-read on SIGHUP and `POST /api/config/reload`
  (`reloadUsejarvisCollabBlock`). The secrets and URLs are read live; turning
  managed mode on or off, or a new `server_url` or `engine_path`, needs a
  restart.

All user-owned sections (personality, voice, stt/tts, authority, channels,
onboarding, ... — see `USER_OWNED_SECTIONS` in `types.ts`) persist to the
vault DB settings store instead:

```typescript
import { saveUserSection, persistUserPatch } from '../daemon/user-settings.ts';

// Most sections: mutate in memory, then persist the section.
config.personality = { ...config.personality, humor: 'dry' };
saveUserSection('personality', config.personality);

// stt/tts are the exception: persist the PATCH, never the merged in-memory
// section — the in-memory value carries DEFAULT_CONFIG fills (provider
// 'openai'/'edge'), and saving those records a provider choice the user never
// made, which defeats the hosted "silent user gets the included voice"
// default. persistUserPatch merges the patch over the stored row (hydrated
// with keychain credentials) and saves that.
config.tts = { ...config.tts, enabled: true };
persistUserPatch('tts', { enabled: true });
```

A legacy `config.yaml` that still carries user sections seeds the DB once at
daemon boot (`importLegacyUserSettings`), after which the file's copies are
ignored (`loadConfig` discards them, exactly like the `llm` block).

### Using Default Config

```typescript
import { DEFAULT_CONFIG } from './config/index.ts';

// Get a fresh copy of defaults
const config = { ...DEFAULT_CONFIG };
```

## Configuration Schema

### `daemon`

Daemon server configuration.

```typescript
daemon: {
  port: number;          // HTTP + WebSocket server port (default: 3142)
  data_dir: string;      // Data directory path (default: ~/.jarvis)
  db_path: string;       // SQLite database path (default: <data_dir>/jarvis.db)
  public_url?: string;   // Public HTTPS origin behind a reverse proxy
  log_file_path?: string;      // Mirror stdout/stderr to this file (unset = none)
  log_file_max_bytes?: number; // Ring size for that file (default: 1 MiB)
  allow_process_inspection?: boolean; // Let same-uid processes read the daemon's /proc (default: false)
}
```

#### `log_file_path`

Jarvis only ever wrote a log file under `jarvis start -d` (the CLI redirects the
detached child's file descriptors) and under launchd. Under systemd - how hosted
instances run - and under Docker there is no file at all, so the only record is
journald or the container runtime. Setting `log_file_path` installs an
in-process sink (`src/util/log-file.ts`) that gives every launch mode the same
file:

- `~` is expanded on load; the parent directory is created if missing.
- Every line is stripped of ANSI escapes, passed through `src/util/redact.ts`,
  and prefixed with an ISO-8601 timestamp, so the file carries no credentials
  and is safe for an operator to read.
- The file is a ring capped at `log_file_max_bytes` (default 1 MiB, clamped to
  4 KiB..64 MiB - `.inf` and other non-finite values fall back to the default).
  Past the cap the oldest lines are dropped from the top on line boundaries; the
  rewrite is atomic (temp file + `rename`), which is why `jarvis logs -f` uses
  `tail -F` - and why a follower sees the whole window reprinted on every
  compaction.
- The ring lives in the daemon's heap, so the cap is an RSS budget as much as a
  disk budget. The window is seeded from the tail of the existing file at
  startup, so a restart (or a crash loop) does not throw away the previous run.
- A single line is truncated to a quarter of the cap before it enters the ring,
  so one huge payload cannot evict the whole window.
- A path that cannot be opened or written degrades to "no file sink" with one
  warning, and a file lost at runtime is retried and rebuilt from the ring. The
  daemon never dies over its log file.
- A FIFO or a symlink at the path is refused: `open(2)` on a FIFO with no reader
  blocks forever, and the sink runs before anything else boots.
- If the launcher already has the daemon's stdout/stderr open on that same file
  (`jarvis start -d`, launchd's `StandardOutPath`, a `StandardOutput=append:`),
  the daemon fstats fds 1/2 against the path and skips the sink entirely - the
  two together would leave those descriptors writing to an unlinked inode.
- Subprocesses spawned with `stdio: 'inherit'` write to the inherited
  descriptors from another process, so their output reaches the terminal and
  journald but not this file.

#### `allow_process_inspection`

Unset or `false` - the default - means the daemon calls
`prctl(PR_SET_DUMPABLE, 0)` at startup on Linux, so no other process running as
the same user can read `/proc/<daemon pid>/environ` (every secret it started
with), list `/proc/<daemon pid>/fd`, attach strace or gdb, or get a core dump out
of it. Set it to `true` when you need to debug the daemon itself.

- Linux only. macOS and Windows get nothing either way, and say so in the log.
- Applied at startup, so a change needs a restart.
- Read through `src/config/process-inspection.ts`, one shared reader with an
  explicit "unusable value" state. `yes`/`no`, `on`/`off` and `1`/`0` are
  accepted as well as booleans, because the YAML 1.2 core schema the parser uses
  makes `allow_process_inspection: yes` the *string* `"yes"`. Anything that is
  not a yes-or-no is reported and treated as `false`: unlike `daemon.port` a bad
  value here does not refuse the config, because there is one reader and a safe
  reading, but it never silently means "allowed".
- If the prctl helper cannot be built or the kernel refuses the call, the daemon
  logs it and starts anyway. Hardening that fails is not worth a daemon that
  will not run.
- What it does not close, measured: `cmdline`, `stat`, `status`, `statm`,
  `cgroup`, `limits`, `mounts` and `mountinfo` stay readable to a same-uid
  process, so the file tools' path refusals (`src/actions/tools/file-path-policy.ts`)
  remain load-bearing.

All three keys live under `daemon:` rather than in a section of their own for
continuity with the rest of the daemon's own settings, not because a top-level
section would be dropped: `loadConfig` deep-merges the parsed file over
`DEFAULT_CONFIG` and discards only the sections listed in
`USER_OWNED_SECTIONS`, so an UNLISTED top-level key survives (that is how the
system-owned `tools:` section reaches the runtime). None has an
entry in `DEFAULT_CONFIG`, but for two different reasons. For the two
`log_file_*` keys it is the `drain_deadline_ms` rule: absent has to stay
distinguishable from "set to the default", and the fallback is applied where the
value is consumed. For `allow_process_inspection` there is simply nothing to
default to - the loader resolves it to a real boolean on every load, so absent
and an explicit `false` are the same thing by the time anything reads it.

### `pebble` (no longer read)

The pebble overlay's two global hotkeys (`summon_hotkey`, `palette_hotkey`)
were read here until 8 December 2026. The notch replaced the pebble that
followed the cursor, and the brain no longer spawns it, so a `pebble:` block
in `config.yaml` is ignored.

### `llm`

Not configurable in `config.yaml`. Providers, credentials, the default model,
and per-tier routing are managed from the dashboard (onboarding or
**Settings > LLM**) and stored in the database and encrypted keychain.
`loadConfig` discards any `llm:` block in the file, and LLM settings are not
read from environment variables. At daemon boot
`mergeLLMSettingsIntoConfig` (`src/daemon/llm-settings.ts`) fills
`config.llm` from the DB; see `LLMConfig` in `types.ts` for its shape.

### `personality`

Core personality traits that guide J.A.R.V.I.S. behavior.

```typescript
personality: {
  core_traits: string[];  // Array of personality traits
}
```

Default traits:
- `loyal`: Committed to serving the user
- `efficient`: Optimizes for speed and resource usage
- `proactive`: Anticipates needs and suggests improvements
- `respectful`: Maintains professional boundaries
- `adaptive`: Learns from interactions and adjusts behavior

### `authority`

Authority and permission levels.

```typescript
authority: {
  default_level: number;  // Default authority level (0-5)
}
```

Authority levels:
- **0**: No permission - ask for everything
- **1**: Read-only operations
- **2**: Safe modifications (non-destructive)
- **3**: Standard operations (default)
- **4**: System changes (config, settings)
- **5**: Full control (destructive operations)

### `active_role`

Active role configuration file name.

```typescript
active_role: string;  // Role file name (e.g., 'default', 'developer', 'assistant')
```

Roles are loaded from `./roles/` directory.

## Default Configuration

```yaml
daemon:
  port: 3142
  data_dir: "~/.jarvis"
  db_path: "~/.jarvis/jarvis.db"
  # public_url: "https://jarvis.example.com"

personality:
  core_traits:
    - "loyal"
    - "efficient"
    - "proactive"
    - "respectful"
    - "adaptive"

authority:
  default_level: 3

active_role: "default"
```

## Example Usage

### Setting Up Data Directory

```typescript
import { mkdir } from 'node:fs/promises';
import { loadConfig } from './config/index.ts';

const config = await loadConfig();

// Ensure data directory exists
await mkdir(config.daemon.data_dir, { recursive: true });

console.log(`Data directory: ${config.daemon.data_dir}`);
console.log(`Database path: ${config.daemon.db_path}`);
```

### Dynamic Configuration Updates

Inside the daemon, mutate the live in-memory config (it is the DB-merged,
authoritative view) and persist the touched section:

```typescript
import { saveUserSection } from '../daemon/user-settings.ts';

ctx.config.personality.core_traits.push('humorous');
saveUserSection('personality', ctx.config.personality);
```

System keys (`daemon.*`) cannot be changed at runtime — edit `config.yaml`
and restart (self-host), or let the hosting server rewrite it (hosted).

## Setup Instructions

1. **Copy Example Config**:
   ```bash
   mkdir -p ~/.jarvis
   cp config.example.yaml ~/.jarvis/config.yaml
   ```

2. **Edit Configuration**:
   ```bash
   nano ~/.jarvis/config.yaml
   ```

3. **Add Model Providers**: start the daemon and add providers and API keys
   in the dashboard (onboarding or **Settings > LLM**), not in the YAML file.

4. **Test Configuration**:
   ```typescript
   import { loadConfig } from './config/index.ts';
   const config = await loadConfig();
   console.log('Config loaded:', config);
   ```

## Environment Variables

LLM providers and API keys are not read from environment variables or from
`${VAR}` placeholders in `config.yaml`; configure them in **Settings > LLM**.

## Migration Guide

If you have an existing config and the schema changes:

1. The deep merge ensures new fields get default values
2. Old fields remain unchanged
3. You can manually add new fields from `config.example.yaml`

## Best Practices

1. **Never commit API keys**: Add `~/.jarvis/config.yaml` to `.gitignore`
2. **Keep backups**: Copy config before major changes, and use `jarvis export` for user data
3. **Document custom settings**: Add comments to your config YAML

## Type Safety

The configuration is fully typed:

```typescript
import type { JarvisConfig } from './config/index.ts';

function validateConfig(config: JarvisConfig): boolean {
  // TypeScript ensures all required fields exist
  if (config.daemon.port < 1024 || config.daemon.port > 65535) {
    return false;
  }

  if (config.authority.default_level < 0 || config.authority.default_level > 5) {
    return false;
  }

  return true;
}
```

## Extending Configuration

To add new configuration sections:

1. **Update Types** (`src/config/types.ts`):
   ```typescript
   export type JarvisConfig = {
     // ... existing fields
     new_section: {
       setting1: string;
       setting2: number;
     };
   };

   export const DEFAULT_CONFIG: JarvisConfig = {
     // ... existing defaults
     new_section: {
       setting1: 'default_value',
       setting2: 42,
     },
   };
   ```

2. **Update Example** (`config.example.yaml`):
   ```yaml
   new_section:
     setting1: "default_value"
     setting2: 42
   ```

3. **Use in Code**:
   ```typescript
   const config = await loadConfig();
   console.log(config.new_section.setting1);
   ```

The deep merge ensures existing configs get new defaults automatically.
