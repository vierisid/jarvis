# Self-Hosting Guide

How to run the Jarvis brain yourself and connect to it securely. This covers
the three common deployment shapes:

1. [Single machine](#1-single-machine) - brain and browser on the same computer
2. [Home LAN](#2-home-lan) - brain on one machine, accessed from others via IP
3. [VPS with a domain](#3-vps-with-a-domain) - brain on a public server behind a reverse proxy

Read [How connections work](#how-connections-work) first if you want the model
in your head; skip straight to your scenario if you just want it running.

## How connections work

Two facts drive every decision below:

**The brain never terminates TLS itself.** The daemon serves plain HTTP on
`daemon.port` (default 3142), or a unix domain socket if `daemon.listen` is
set. If you want HTTPS - and for anything beyond a single machine you do -
you put a reverse proxy (Caddy, nginx, traefik) in front. The daemon honors
`X-Forwarded-Proto`, so cookies and redirects behave correctly behind a
proxy.

`daemon.port` must be a whole number from 1 to 65535. A quoted port
(`port: "8080"`) is accepted and means the same as an unquoted one. Anything
else - `0`, out of range, fractional, `"8080abc"` - aborts startup with a
message naming the value, rather than quietly falling back to 3142. `0` is
rejected on purpose: it means "bind any free port", which leaves nothing able
to say afterwards which port that was. The same goes for a `daemon.listen` the
daemon will not resolve, and for a file it cannot load at all.

When the port cannot be determined, `jarvis stop` stops the daemon by PID only
and skips port cleanup instead of clearing 3142, because on that machine 3142
belongs to something else. A running daemon is always stoppable regardless: it
records the port it bound in its lock file, which `jarvis stop` reads first. A
`JARVIS_PORT` left over in your shell does not stand in for a broken
`daemon.port` - the daemon rejects the file before it ever reads the env var, so
that port is not Jarvis's either - but `jarvis stop --port N` is still honored,
for stopping a daemon whose config was edited after it started.

`jarvis stop` never stops a program that is not this Jarvis. With a daemon
holding the lock, it signals the PID its lock file names only once that process
is shown to hold the lock, before SIGTERM and again before SIGKILL. A daemon in
a Docker container writes its own PID there (1), which is a different process
outside the container, so from the host it is refused rather than signalled:
stop it with `docker stop`. Inside the container (`docker exec <c> jarvis
stop`) it is the daemon, and stopping it stops the container.

With no daemon holding the lock, `jarvis stop` still looks at the port, but it
signals a listener only when both are true: its command line is this install's
`jarvis`, and it holds this data folder's lock file open, which the daemon does
for its whole life. On Linux that is also recognised after the lock file, or
the whole data folder, was deleted under it, but only when `jarvis stop` can
read the daemon's open files: as root, or with `daemon.allow_process_inspection`
set (the daemon otherwise hides them). Anything else on the port is left
running and named (program and PID), with the command to see what it is (`lsof
-nP -iTCP:<port> -sTCP:LISTEN`, or `netstat -ano | findstr :<port>` on
Windows). That includes another program, and a Jarvis from this install running
for a different data folder. Such a listener does not make `jarvis stop` fail;
it fails, and says the port is still occupied, only when this data folder's own
daemon is still on the port. A program run by another user may not show up at
all without root; `sudo lsof -nP -iTCP:<port> -sTCP:LISTEN` shows it. `--port
N` and `--port=N` both work, and a `--port` with no usable value is an error
rather than the default.

`jarvis restart` starts the daemon the way the running one was started:
detached or not, with the same `--port`, `--data-dir`, `--no-open`,
`--no-local-tools` and `--system-config`. It reads that from `jarvis.launch.json`
next to the lock file. Flags you pass to `restart` replace the recorded ones.
`jarvis start -d` reports success only once the daemon answers on its port; if
the port is taken it says so and exits non-zero.

**Access is JWT-only by default.** There is no shared password or token. You
enroll devices:

```
jarvis enroll "my-desktop"
```

This mints a long-lived enrollment token (ES256 JWT) and prints it. The
enrollment token is accepted on exactly two endpoints: `/sidecar/connect`
(the sidecar WebSocket) and `POST /sidecar/token`, which exchanges it for a
short-lived access token (10 minutes). That access token is a bootstrap, not
the thing the dashboard runs on: a panel opens with it in the URL, the brain
trades it for a panel session, and everything else - dashboard, API, `/ws` -
is authorized by that session's cookie. The desktop sidecar app handles all of
it: paste the enrollment token into it once, and it connects, mints as needed,
and opens dashboard panels that are already authenticated.

A panel session lasts until whichever comes first: the device is revoked, the
panel has been closed for 4 hours while that device's sidecar is connected, or
an absolute 12-hour cap. A sleeping or offline machine accrues no idle time at
all, so closing the lid over lunch does not cost you your open windows, and
neither does a brain restart - sessions are persisted.
A browser that arrives after its session ended gets a plain page saying so,
with the way back: open Jarvis again from the desktop app, or mint a fresh
device token with `jarvis enroll`. API and WebSocket callers still get a JSON
`401`.

The only public (unauthenticated) routes are `/health`, `/sidecar/connect`,
the JWKS endpoint (`/api/sidecars/.well-known/jwks.json`), and
`/api/webhooks/*`.

Device management runs without the daemon (the CLIs open the database
directly), so you can manage devices over SSH:

```
jarvis enroll "<name>"            # mint (or re-mint) a device token
jarvis enroll "<name>" --rotate   # re-enroll AND invalidate all previous tokens
jarvis sidecars list [--json]     # list enrolled devices
jarvis revoke <sid>               # revoke a device
```

Revoking takes effect within ~30 seconds on a running daemon (it sweeps and
severs live sessions of revoked devices), and immediately for new
connections and token mints.

### The URL baked into enrollment tokens

`jarvis enroll` embeds the brain's address into the token - that is where the
sidecar will connect. It comes from `daemon.public_url` in `config.yaml`
(environment override: `JARVIS_PUBLIC_URL`). The older `daemon.brain_domain`
and `JARVIS_BRAIN_DOMAIN` names remain supported as aliases. If unset, tokens
point at `localhost:<port>` and only work for sidecars on the same machine;
the CLI warns when this happens.

The scheme rules are secure by default:

- A full URL is respected: `https://jarvis.example.com` gives `wss`,
  `http://192.168.1.10:3142` gives plain `ws`.
- A bare host is assumed **secure** (`wss`/`https`) unless it is a loopback
  address (`localhost`, `127.0.0.1`, `[::1]`).

The consequence: a bare LAN IP like `192.168.1.10:3142` produces a `wss://`
URL, and the sidecar will fail its TLS handshake against the plain-HTTP
daemon. Plaintext to anything that is not loopback must be spelled out with
an explicit `http://` prefix. It is never inferred, so a public brain can't
silently downgrade to sending tokens in the clear.

### Troubleshooting `401` or "invalid enrollment key"

The enrollment JWT is the only source of truth for the sidecar connection.
Its signed `brain` and `jwks` claims cannot be corrected in the sidecar after
the token is issued. A token minted while `daemon.public_url` is missing or
wrong must be replaced; editing `brain:` in `sidecar.yaml` does not repair it.

On the brain machine:

1. Set `daemon.public_url` to the exact origin the sidecar can reach. Include
   `http://` for an intentionally plaintext LAN deployment; use `https://` for
   a reverse proxy or public deployment.
2. Restart Jarvis so every service resolves the same public origin.
3. Run `jarvis enroll "<device-name>" --rotate` to mint a token with corrected
   signed claims and invalidate earlier tokens for that device.
4. Replace the saved token on the sidecar and reconnect.

You can inspect the non-secret destination before copying a token by decoding
its JWT payload locally and checking that `brain` names the WebSocket endpoint
and `jwks` names the matching public-key endpoint. Do not paste enrollment
tokens into online JWT debugging sites: they grant access to the brain.

Common misconfigurations:

- `brain` contains `localhost` but the sidecar is on another machine: set a
  reachable LAN or public URL and re-enroll.
- `brain` uses `wss://` against the daemon's plain HTTP port: either include
  `http://` in the LAN `public_url`, or terminate HTTPS at a reverse proxy.
- The URL is correct but returns 401 after a reinstall or data-directory
  change: the brain is using a different enrollment signing key; re-enroll.
- A reverse proxy serves the dashboard but not WebSocket upgrades or the JWKS
  route: proxy the entire origin, including `/sidecar/connect` and
  `/api/sidecars/.well-known/jwks.json`.

### First-time setup escape hatch

Enrollment normally happens from the CLI (`jarvis enroll`). If you are
setting up without a sidecar and need the dashboard open before any device
exists, `config.yaml` accepts:

```yaml
auth:
  insecure_open_access: true
```

While this is on, **anyone who can reach the daemon can use your Jarvis** -
the daemon logs a loud warning on every boot. Use it on a machine that is
not exposed (or reachable only via localhost/SSH tunnel), enroll your first
device, then remove the flag and restart. While it is on, the dashboard
answers only when it is addressed as `localhost`, by IP address, or by the
host of `daemon.public_url`; any other name (including this machine's LAN
hostname) is refused, so a web page cannot reach it by re-pointing a domain at
your machine. To use a LAN or tunnel name during setup, set it as
`daemon.public_url`. It can only be enabled by editing
the file on the server; nothing in the dashboard or API can turn it on.

## 1. Single machine

The simplest case, and the only one that needs no TLS at all.

```
jarvis start
jarvis enroll "my-desktop"    # paste the token into the desktop sidecar app
```

Browsers treat `localhost` as a secure context, so the dashboard at
`http://localhost:3142` gets microphone access (voice), clipboard,
and every other gated API without a certificate. Enrollment recognizes
loopback and mints plain `ws://localhost:3142` tokens. Everything works.

## 2. Home LAN

Brain on one machine (say `192.168.1.10`), dashboard and sidecars on others.

Set the brain address so tokens point somewhere reachable, with an explicit
`http://` since there is no TLS on the LAN:

```yaml
daemon:
  public_url: "http://192.168.1.10:3142"
```

Then enroll each device and paste the token into its sidecar. Remember:
without the explicit `http://`, a bare `192.168.1.10:3142` is treated as
secure and the sidecar will try `wss://` and fail to connect.

### What works over plain HTTP on a LAN

Auth works: the session cookie is intentionally not marked `Secure` on plain
HTTP, so the flow functions. Chat, tools, workflows - all fine. Sending a
credential in cleartext across your own LAN is the accepted tradeoff here;
don't do it on a network you don't trust.

What does NOT work from a `http://192.168.x.x` dashboard is anything the
browser gates behind secure contexts. That is browser policy and cannot be
polyfilled:

- **No microphone**: voice input is unavailable.
- **Clipboard**: copy buttons fall back to select-and-copy manually.

### Getting the full experience on a LAN

Any of these turns the dashboard into a secure context (and lets enrollment
default to `wss`):

- **SSH tunnel / port-forward**: `ssh -L 3142:localhost:3142 user@192.168.1.10`,
  then browse `http://localhost:3142`. Zero config, since localhost is a
  secure context.
- **Tailscale**: install it on the machines and use `tailscale cert` /
  Tailscale Serve for automatic HTTPS between your own devices.
- **Local CA**: run Caddy with its internal CA (or mkcert) on the brain
  machine and trust the certificate on your client devices.

## 3. VPS with a domain

The production shape: a reverse proxy owns ports 80/443 and TLS, the daemon
listens privately behind it. Set `daemon.public_url` (or the
`JARVIS_PUBLIC_URL` environment variable) to the public HTTPS origin and
restart Jarvis — network configuration is deliberately config-file/env only,
never editable from the dashboard.

`~/.jarvis/config.yaml` on the VPS:

```yaml
daemon:
  port: 3142                                    # bound behind the proxy
  public_url: "https://jarvis.example.com"      # OAuth, webhooks, device tokens
```

Caddy makes the proxy a two-liner (automatic Let's Encrypt certificates,
WebSocket support out of the box):

```
jarvis.example.com {
    reverse_proxy 127.0.0.1:3142
}
```

nginx needs the WebSocket upgrade and forwarded-proto headers spelled out:

```nginx
server {
    listen 443 ssl;
    server_name jarvis.example.com;
    # ssl_certificate / ssl_certificate_key ...

    location / {
        proxy_pass http://127.0.0.1:3142;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
    }
}
```

Jarvis uses `public_url` as the authoritative external origin for OAuth
callbacks, sidecar enrollment, CORS, and generated public links. It is never
inferred from request headers: if it is unset, Jarvis assumes
`localhost:<port>` and warns when requests appear to come through a proxy.

For Google OAuth, register this exact Authorized redirect URI in Google Cloud:

```text
https://jarvis.example.com/api/auth/google/callback
```

Settings → Integrations displays the resolved value reported by the daemon, so
you do not need to translate a localhost example manually.

> **Upgrading with `brain_domain` set?** The dashboard Google flow used to
> always call back to `http://localhost:3142/...`; it now calls back to your
> configured origin. Register the new redirect URI shown in Settings →
> Integrations in Google Cloud, and make sure that origin routes to the
> daemon, or re-connecting Google will fail.

Make sure port 3142 is not directly reachable from the internet (bind
firewall rules accordingly, or use the unix socket below and skip TCP
entirely). If you expose it raw, the failure mode is at least the safe one:
tokens enrolled against the `https://` domain use `wss` and will refuse to
connect over plain HTTP - but the dashboard would be reachable in cleartext,
so don't.

Then, over SSH on the VPS:

```
jarvis enroll "my-laptop"
```

Because `public_url` is an `https://` URL, the token carries
`wss://jarvis.example.com/sidecar/connect`. Paste it into the sidecar on
your laptop and everything - dashboard included - flows through TLS. The
dashboard is a secure context, so voice and all other features work.

### Unix socket instead of a TCP port

If the proxy runs on the same host, you can remove the TCP listener
entirely:

```yaml
daemon:
  listen: "unix:/run/jarvis/jarvis.sock"
```

```
jarvis.example.com {
    reverse_proxy unix//run/jarvis/jarvis.sock
}
```

The daemon binds only the socket (created mode 0660, so put the proxy user
in your group), and nothing on the machine can reach it over TCP.

### Headless servers and the browser

A VPS usually has no display. Set:

```yaml
browser:
  local: false
```

and the brain will never try to launch a local Chromium; browser actions
route to a connected sidecar's browser (your desktop) instead.

A sidecar's browser applies the same rules as the brain's own, on the machine
it runs on: it opens only `http://`, `https://`, `data:` and `about:blank`
URLs, fails any request for a local file inside the browser itself, and
refuses to snapshot, screenshot or run script in a page showing a local file
or one of the browser's own `chrome://` pages. So a `file:///` URL is refused
whether the model asks the brain or a sidecar, and typing one into a visible
sidecar browser's address bar gets you a page the model cannot read.

If you do run the local browser on Linux, Jarvis keeps Chrome's sandbox on.
Before the first launch it starts Chrome once, headless, to check that the
sandbox works. It drops the sandbox only if that check fails with Chrome's
"No usable sandbox" error, or if the brain runs as root. The log says which
of the two happened. Some hosts pass that check but still can't start a
sandboxed Chrome: containers with a restrictive seccomp profile, or kernels
without unprivileged user namespaces. On those, the launch fails with "CDP
not reachable". Only on a host you trust, turn the sandbox off yourself:

```bash
JARVIS_BROWSER_NO_SANDBOX=1 jarvis start
```

For the systemd user service, run `systemctl --user edit jarvis.service` and
add `Environment=JARVIS_BROWSER_NO_SANDBOX=1` under `[Service]`.

Without the sandbox, a bug in a page the model visits can run with the
brain's own privileges. Prefer fixing the host, for example by enabling
unprivileged user namespaces, and fall back to `browser.local: false` if you
can't.

### Where the assistant may upload files from

`browser_upload_file` sends a file's bytes to whatever page the browser is on,
so it only sends files from folders meant for sharing:

- your document folders - `~/Documents`, `~/Downloads`, `~/Desktop`,
  `~/Pictures`, or wherever your desktop actually puts them (the `XDG_*_DIR`
  settings and `~/.config/user-dirs.dirs` are both read, so a localized
  `~/Dokumente` works, and both names are allowed if you have both);
- your cloud-drive folders, when they exist: `~/OneDrive`, `~/Dropbox`,
  `~/Nextcloud`, `~/Sync`, and on macOS `~/Library/CloudStorage` and iCloud
  Drive;
- the site builder's projects directory;
- `<data dir>/uploads`, a staging folder for anything else you want to share.
  Jarvis creates it at startup, readable only by you.

The folder list is fixed when the daemon starts, so changing your desktop's
folder settings needs a restart to take effect.

Anything else is refused, with a message telling the assistant to ask you to
move the file. To add a folder:

```yaml
browser:
  upload_roots:
    - ~/Sync/shared
    - /mnt/data/exports
```

This is worth setting if your files live somewhere unusual - a second drive, a
network share, or, on WSL, your Windows profile (`/mnt/c/Users/<you>/Downloads`),
which is not one of the defaults because the brain cannot tell which Windows
account is yours. A file the assistant produced in `/tmp` is also outside the
list: have it write to `<data dir>/uploads` instead, or move the file yourself.

Adding a folder can only ever *narrow* what leaves your machine. The refusal
list from earlier releases still runs first and underneath: hidden entries like
`~/.ssh` and `~/.aws`, the Jarvis data directory, `/proc`, `/etc`, `AppData`,
`~/Library` and the credential locations named by `GNUPGHOME`, `KUBECONFIG` and
friends are refused even inside a folder you allow. A folder set to `/` or to
your home directory is dropped, because it would put the old guessing game back.

Uploads into a page with an opaque origin - a `data:` document, `about:blank` -
are refused whatever the folder. Such a page only reads the file back to the
model, which is what `read_file` is for. Every upload still needs a click, and
the card names the resolved path, the file size and the origin of the page that
will receive it; if the page moves to another origin between the card and your
click, the upload is refused and the assistant has to ask again.

### What the assistant cannot read

`read_file` and `list_directory` refuse Jarvis's own credentials, whatever path
is used to reach them. Resolved first, so a symlink, a hard link, a relative
path and a `/proc/self/root/...` spelling all land on the same verdict:

- process memory and startup state: `/proc/<pid>/environ`, `mem`, `cmdline` and
  friends, for every process, not just Jarvis's. Your daemon's environment is
  where `ANTHROPIC_API_KEY` and `JARVIS_WORKFLOW_ENCRYPTION_KEY` live. Use
  `run_command` if you want the assistant to inspect a process; that is a
  higher-authority action and will ask.
- key material in the data and secrets directories: `.secrets.key`,
  `.secrets.enc`, `workflow-encryption.key` (and a leftover `.tmp` beside it,
  which is a second link to the same key), `google-tokens.json`, `sidecar-keys/`,
  the vault database, and the local Chrome profile with your cookies.
- `config.yaml` and `sidecar.yaml`, which can hold a bot token or a provider key.
- the files your daemon's environment comes FROM: its systemd unit and drop-ins,
  its launchd plist, anything an `EnvironmentFile=` in that unit points at,
  `/etc/default/*`, `/etc/sysconfig/*`, `/etc/environment` and
  `~/.config/environment.d/*`. Closing `/proc` while leaving the unit readable
  would have been cosmetic.
- a `jarvis export` archive, which holds the key material above verbatim.

Your own files are untouched: documents, logs, `~/.gitconfig`, `~/.config`,
project files and `~/.jarvis/logs` all read as before, and `~/.jarvis` is still
listable. A shell startup file is a special case - `~/.bashrc`, `~/.zshrc`,
`~/.config/fish/config.fish` and the like read normally, but if one of them
actually assigns a provider key or the workflow key, that read is refused,
because it is the same disclosure as reading the daemon's environment. Move such
a key into the keychain or the unit file and the rc file reads again.

Every refusal is logged by the daemon with the path and the reason. A burst of
them is worth looking at: a turn that keeps reaching for credentials is the
clearest sign of a prompt injection you will get.

This is containment for the file tools, not a sandbox. `run_command` and
workflow code steps run as your user, so they do not go through the file
tools at all. On Linux, workflow code steps and pieces run inside the
engine's file sandbox instead (see
[The workflow engine's file sandbox](#the-workflow-engines-file-sandbox)).

On Linux the daemon closes that route underneath them: at startup it calls
`prctl(PR_SET_DUMPABLE, 0)`, which makes its own `/proc` entry unreadable to
every other process running as the same user. `cat /proc/<daemon pid>/environ`
returns "Permission denied" instead of the environment the daemon was started
with, `/proc/<daemon pid>/fd` no longer lists its open files, and strace, gdb
and core dumps of the daemon stop working without root. Nothing needs enabling;
it is the default.

What it does not do: it is Linux-only (macOS and Windows get nothing), it is not
a boundary against the same user -- who can still read `~/.jarvis`, the keychain
and the log file directly, and can restart the daemon -- and a few `/proc`
entries stay readable by design, including `cmdline`, `mounts` and `mountinfo`.
The file tools still refuse those by path, so both layers matter.

To turn it off, when you need to strace, gdb or get a core dump out of the
daemon itself:

```yaml
daemon:
  allow_process_inspection: true
```

It takes effect at startup, so restart the daemon afterwards. `yes`/`no`,
`on`/`off` and `1`/`0` work as well as `true`/`false`; anything that is not a
yes-or-no is reported in the log and treated as `false`, so a typo cannot switch
the hardening off quietly. Each boot logs which way it went, and says so too
when the kernel refused the call or the helper could not be built -- the daemon
starts either way rather than failing over a hardening step.

### `--no-local-tools` and the site builder

`jarvis start --no-local-tools` (the Docker image sets it) stops the general
tools from acting on the machine the brain runs on. `run_command`,
`read_file`, `write_file`, `list_directory`, the clipboard, screenshots, the
desktop tools and the local browser only work when they are routed to a
connected sidecar, which is your own machine. Without one they refuse.

The flag does **not** cover the site builder. Site projects live on the
brain's host, and building them runs code there:

- `site_run_command` runs a shell command in the project directory, such as
  `bun add react-router`;
- creating a project runs the template's scaffolder and `make install`,
  which runs package install scripts;
- the preview server runs `make dev`, which executes the project's own
  `Makefile` and build config (a `vite.config.ts`, for example).

Every one of those is code the model can write, running with the daemon's
user and permissions on the host. The daemon logs a warning at startup when
`--no-local-tools` is set and the site builder is enabled. If the brain's
host must not run model-written code at all, turn the site builder off.
`sites` is a user-owned section, so a value in `config.yaml` is imported
into your stored settings on the next start:

```yaml
sites:
  enabled: false
```

### Turning desktop control off

**Settings > General > Desktop control** (or `desktop.enabled: false` in
`config.yaml`) stops Jarvis from asking for or acting on the desktop of any
machine: no window lists, screenshots, screen reading, clipboard reads or
writes, clicks, typing, key presses, app launches or window focus, and screen
awareness ignores what the desktop app sends. The browser tools keep working.
The Settings switch applies at once and works on hosted installs too; a
`config.yaml` edit is imported at startup, so restart the daemon after it.

It does not cover `run_command`. A shell command can capture the screen or send
input on its own, and a list of such commands would never be complete, so the
terminal keeps its own approvals and `--no-local-tools` instead. The desktop
app (0.13.0 and later) also pauses its own screen and clipboard observers while
the switch is off, so it takes no screenshots and reads no clipboard. An older
desktop app keeps running them, and the brain drops what it sends.

Workflows follow the switch too: while it is off, a workflow step that uses
`get_clipboard` or `set_clipboard` (or any desktop tool) is refused, and a
workflow triggered by `observer.clipboard_changed` does not fire.

### Timezone

A VPS typically runs on UTC. Set your IANA timezone so cron triggers and
morning/evening routines fire at your wall-clock time:

```yaml
timezone: "Europe/Rome"
```

### Autostart: keeping the daemon running

`jarvis autostart` writes and enables the service that starts JARVIS at login and
brings it back after a crash. It is the only thing in JARVIS that installs one:

| Platform | What it installs |
| --- | --- |
| Linux | a systemd **user** service, `~/.config/systemd/user/jarvis.service`, plus `loginctl enable-linger` so it also starts at boot rather than only at login. The install says so when lingering could not be enabled. |
| macOS | a launchd **user** agent, `~/Library/LaunchAgents/ai.jarvis.daemon.plist`, which starts at login. There is no boot equivalent. |

```bash
jarvis autostart               # install or refresh the definition, and start it
jarvis autostart --no-start    # install it, start nothing now
jarvis autostart --force       # overwrite a definition that differs from this version's
jarvis autostart --status      # manager, path, state, enablement, overrides, drift
jarvis autostart --uninstall   # stop the service and remove the definition
```

`--status` also names any `jarvis.service.d/*.conf` drop-in, because everything
else here reads the main unit file: the drift detector goes quiet entirely once a
drop-in exists, and `systemctl --user cat jarvis.service` is the only thing that
shows the merged result.

A unit whose text is already current but which systemd will not start by itself
is repaired without rewriting the file: `installSystemd` writes before it reloads
and enables, so a failure at either of those steps leaves exactly that state, and
re-running `jarvis autostart` enables it and says so.

**It refuses to overwrite a definition it did not just write.** When the file on
disk differs from the one this version would install, the command prints the
differing lines, writes nothing and exits non-zero. There is no way for it to
tell an install from an older JARVIS apart from an edit you made on purpose: the
drift detector below is tolerant of extra keys by design, and the generated text
depends on the shell that installs it (`bun` is resolved through `PATH`, and
`JARVIS_HOME` is carried into the unit when it is set). So the decision is
yours - `--force` to take this version's definition, or a drop-in to keep both:

```bash
systemctl --user edit jarvis.service   # Linux: a drop-in survives a reinstall
```

Differences in comments and blank lines are not differences: the comparison is
over systemd directives (`[Service] Restart=on-failure`) and over plist key/value
pairs (`KeepAlive.SuccessfulExit=<false/>`), so a note you added and a rationale
this version reworded neither demand `--force` nor cause a rewrite. The flip side
is that `--force` replaces the whole file, comments included, and the command
counts the ones it would take with it before you decide.

**What it starts, and what it leaves alone.** A fresh install is started
immediately, but only when no daemon holds the lock file: the service's own
`ExecStart` is `jarvis start --foreground`, which exits non-zero against a live
lock, and under `Restart=on-failure` that would be five failed starts and a unit
left **failed** - installing autostart would have taken down a daemon that was
running perfectly well. When a daemon is already running the command says so and
stops there. A refresh never restarts anything either, because the running daemon
may not be the service's own; it prints the command that applies the new
definition:

```bash
systemctl --user restart jarvis.service                       # Linux
launchctl bootout gui/$(id -u)/ai.jarvis.daemon && \
  launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/ai.jarvis.daemon.plist   # macOS
```

**On macOS, a `jarvis restart` hands the daemon out of the agent.** systemd has
`routeRestart` (#525) and restarts the unit itself; launchd has no counterpart, so
`jarvis restart` and `jarvis update` stop the daemon, which now exits cleanly and
is deliberately not relaunched, and start a new one as a child of your shell. It
runs, but the agent is not supervising it until your next login. `jarvis restart`
prints that, and the way back is:

```bash
jarvis stop && launchctl kickstart -k gui/$(id -u)/ai.jarvis.daemon
```

`jarvis autostart --uninstall` stops the service and removes the definition, and
nothing else - `jarvis uninstall` is the one that removes JARVIS itself, and it
removes autostart first so the daemon is not relaunched halfway through.

**Outside a service manager, `jarvis update` and `jarvis restart` restart the
daemon the way it was started.** Both read `jarvis.launch.json` beside the lock
(see `jarvis restart` above). `jarvis update` passes on the recorded `--port`,
`--data-dir`, `--no-local-tools` and `--system-config`, and always restarts the
daemon detached and without opening the dashboard. It records that daemon as
detached, as `jarvis start -d` does, so a later `jarvis restart` keeps it in the
background. `jarvis restart` prints the
options it took from the record. A daemon that recorded nothing, such as one
started by an older version, is restarted with the defaults (or, for `restart`,
the flags given), and the command says so. `jarvis start -d` hands its detached
child the same options; it used to drop `--data-dir` and `--no-local-tools`.

`--data-dir` and `--system-config` are recorded as absolute paths, resolved
against the directory `jarvis start` ran in, so a restart or update run from
another directory reuses the same folders.

The record is written mode 0600 through a temporary file renamed into place, so
it never follows a symlink. It names the daemon's pid and is removed when that
daemon exits; a record for another pid, one that is a symlink, belongs to
another user or is writable by anyone else is ignored. Its values are checked
again before use (a port in range, absolute paths that cannot be read as a flag)
and passed as arguments, never through a shell.

### Running under systemd

When the daemon is the main process of a systemd **user** unit, such as the `jarvis.service` that `jarvis autostart` installs, `jarvis restart` and `jarvis update` hand the work to systemd. Otherwise they stop and start the daemon themselves. They used to do that in every case, and it went wrong in two ways:

- Run from inside the service, for example by the assistant's `run_command`, the command was part of the unit. It stopped the daemon, and systemd then killed the command before it could start a new one. JARVIS stayed down.
- Run from a terminal, the new daemon ran outside the unit, so systemd no longer supervised it.

What happens now:

- **`jarvis restart`**
  - From a terminal: runs `systemctl --user restart <unit>` and waits up to 20 s for the new daemon.
  - From inside the service: schedules that restart two seconds out, through a transient timer, and returns at once. The command's output still reaches whoever ran it.
  - Start flags such as `-d` and `--port` are ignored, because the unit's `ExecStart` decides.
- **`jarvis update`**
  - Runs as a transient unit, `<unit>-update`. It stops the service, installs, and starts the service again, whether the install worked or not.
  - From a terminal, it follows that unit's journal until the unit finishes or hits its time limit. Anywhere else it returns straight away.
  - Follow it with `journalctl --user -u jarvis-update -f`. `jarvis status` shows the result of the last one, as long as that result still matches the installed version.
- **Safety net:** the updater's `ExecStopPost` starts the service whenever the updater ends, even if it crashed, was killed, or hit its time limit. The limit is `RuntimeMaxSec`: roughly 35 minutes, more if the unit's `TimeoutStopSec` is longer. The install steps together get 30 minutes, and no single step gets more than 10.
  - One consequence: a `jarvis stop` or `systemctl --user stop` issued while an update is running is overridden when the updater finishes. Wait for the update to end, then stop.
- **Environment:** the daemon is always started by its own unit, so it keeps the unit's `Environment=` and `EnvironmentFile=`. The updater gets only what an install needs:
  - `PATH`, `HOME`, `JARVIS_HOME`, `BUN_INSTALL`, `XDG_CONFIG_HOME`;
  - locale settings and `TMPDIR`;
  - proxy settings and CA bundles;
  - registry URLs.

  Registry tokens are not passed on. They belong in your `.npmrc` or `bunfig.toml`, which the updater reads from `HOME`. On systemd 250 and later the values are passed by name, so they never appear on a command line. On older versions they do, briefly, and a proxy password in `HTTPS_PROXY` is then visible to your own user in the process list.
- **`jarvis stop` and `jarvis drain`** still signal the daemon directly. It drains and exits cleanly, and the unit shows as inactive, just as `systemctl --user stop` would leave it.
- **When `systemctl --user` cannot be reached:**
  - From inside the service, or when the daemon was started by the user manager itself, the command refuses and leaves JARVIS running. It tells you the `systemctl` command to run from a login shell.
  - Otherwise, for example a daemon started by hand inside some other service such as a tmux unit, it falls back to stopping and starting the daemon itself.
- **System-level units** (`/etc/systemd/system`) are not handled. Restart those with `systemctl` yourself.

### What the generated unit sets, and why

The unit JARVIS writes (`~/.config/systemd/user/jarvis.service`) makes three choices worth knowing about:

- **`ExecStart=... start --foreground --no-open`.** The service starts at login, after a crash and after an update. Without `--no-open` each of those starts tries to open a browser: a failed attempt on a headless box, a tab popping up on a desktop.
- **`Restart=on-failure`, not `always`.** A crash exits non-zero (3 for an uncaught exception, 4 for an unhandled rejection), so systemd restarts it. A deliberate shutdown exits 0, and `jarvis stop` and `jarvis drain` signal the daemon directly rather than going through `systemctl`: under `Restart=always` systemd would bring JARVIS back five seconds after the CLI told you it had stopped.
- **`StartLimitIntervalSec=120` with `StartLimitBurst=5`.** A daemon that dies the moment it boots is restarted five times, about twenty seconds apart in total, and then left alone: systemd marks the unit **failed** and will not start it again by itself, so `jarvis status` shows JARVIS stopped and `systemctl --user status jarvis.service` says why. Without a limit it would be relaunched every `RestartSec` for as long as the machine is up, which is worse than being down: nothing tells you, and the loop burns CPU and log space. systemd's own default limit (five starts in ten seconds) can never be reached at `RestartSec=5`, so the unit sets its own.

  The limit counts **every** start in the window, deliberate ones included, so a unit that has hit it refuses the next start. JARVIS runs `systemctl --user reset-failed` before each restart and update it asks for, so those never trip over it. `jarvis autostart` deliberately does not: its start is blocking, so systemd's own "Start request repeated too quickly" reaches you instead of being cleared behind your back. If you hit the limit:

  ```bash
  systemctl --user reset-failed jarvis.service
  systemctl --user start jarvis.service
  ```

### What the generated launchd plist sets, and why

The plist JARVIS writes (`~/Library/LaunchAgents/ai.jarvis.daemon.plist`) makes
the same choices as the unit above, as far as launchd allows:

- **`ProgramArguments` ends in `--no-open`,** for the reason the unit has it: the
  agent starts at login and after a crash, and each of those would otherwise try
  to open a browser.
- **`KeepAlive` is a dictionary with `SuccessfulExit=false`,** not `<true/>`.
  That is launchd's `Restart=on-failure`: a non-zero exit is relaunched, exit 0 is
  left alone. With the plain `<true/>` earlier versions wrote, launchd relaunched
  the daemon after **any** exit - `jarvis stop` signals the daemon directly and
  never goes through `launchctl`, so a stop was undone under a new pid while the
  CLI printed success (at once, not ten seconds later: `ThrottleInterval` only
  bounds how often a job that has just started may respawn). `jarvis autostart --force`
  replaces such a plist, and `jarvis status` names it in the meantime.

  A death by signal is not exit 0 either, so it is relaunched too. That covers a
  real kill, and also the `SIGKILL` `jarvis stop` falls back to when the drain
  overruns its deadline: to stop a daemon that will not drain and keep it
  stopped, remove autostart first (`jarvis autostart --uninstall`, or
  `launchctl bootout gui/$(id -u)/ai.jarvis.daemon`).
- **There is no crash-loop bound.** launchd throttles the respawns of a job that
  keeps dying to about one per ten seconds (`ThrottleInterval`) and never gives
  up, and it has no equivalent of `StartLimitBurst`. So a daemon that dies the moment it boots is retried for as
  long as you stay logged in, where systemd would have left the unit failed. This
  is the one asymmetry between the two platforms that JARVIS cannot close from
  the definition; watch `~/.jarvis/logs/jarvis-error.log`, which the plist points
  the agent's stderr at.

### Refreshing an autostart service

A unit or launchd plist is only rewritten when autostart is installed again, so a service installed by an older version keeps whatever it was written with. `jarvis status` says so when it can tell, and names what the old definition still does.

The fix is `jarvis autostart`: it prints how the definition on disk differs from
this version's and writes nothing, and `jarvis autostart --force` replaces it.
See [Autostart: keeping the daemon running](#autostart-keeping-the-daemon-running)
for why the two steps are separate.

To fix an existing `jarvis.service` without replacing it, keeping your own edits,
add an override instead:

```bash
systemctl --user edit jarvis.service
```

```ini
[Unit]
StartLimitIntervalSec=120
StartLimitBurst=5

[Service]
# The empty assignment clears the old command; the second line replaces it.
# Keep your own paths -- copy them from: systemctl --user cat jarvis.service
ExecStart=
ExecStart=/home/you/.bun/bin/bun /path/to/jarvis/bin/jarvis.ts start --foreground --no-open
```

`systemctl --user daemon-reload` is run by `edit` itself; `systemctl --user restart jarvis.service` applies it. An override lives in `jarvis.service.d/override.conf` and survives a reinstall of the unit, which is also why `jarvis status` stops reporting drift once a drop-in exists: it cannot tell what the override changed.

On macOS there is no drop-in mechanism, so either let `jarvis autostart --force`
write the plist and copy your own changes back into it, or edit it by hand: add a
`<string>--no-open</string>` entry after `<string>--foreground</string>` in
`ProgramArguments`, and replace

```xml
  <key>KeepAlive</key>
  <true/>
```

with

```xml
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
```

then `launchctl bootout gui/$(id -u)/ai.jarvis.daemon` and `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/ai.jarvis.daemon.plist` to load it. Until that `KeepAlive` is a dictionary, the plist relaunches the daemon after a clean exit too, so a `jarvis stop` on macOS is undone moments later unless you remove autostart first (`jarvis autostart --uninstall` does exactly that, and `jarvis uninstall` does it in the right order).

### Logs

`jarvis start -d` redirects the detached daemon's output into
`~/.jarvis/logs/jarvis.log`, and `jarvis logs [-f]` tails it. Under **systemd**
or **Docker** that redirection does not happen: output goes to journald
(`journalctl -u jarvis`) or `docker logs`, and there is no file. To get the same
file in every launch mode, point the daemon at one:

```yaml
daemon:
  log_file_path: "~/.jarvis/logs/jarvis.log"
  log_file_max_bytes: 1048576   # optional, defaults to 1 MiB
```

The daemon then mirrors its own stdout and stderr into that file, on top of
whatever the terminal or the service manager already receives. Lines are
stripped of ANSI escapes, run through the credential redactor, and stamped with
an ISO-8601 timestamp. The file is a ring: past `log_file_max_bytes` the oldest
lines are dropped from the top, so it settles at roughly that size and never
fills the disk. Leave `log_file_path` unset and no file is written.

`log_file_max_bytes` is a MEMORY budget too, not only a disk one: the window is
kept in the daemon's heap so the file can be rewritten from it, so a 64 MiB cap
costs ~64 MiB of RSS. Values below 4 KiB are raised and values above 64 MiB (or
a non-finite one, which is what `log_file_max_bytes: .inf` gives you) are
lowered, with a warning on stderr.

Three caveats.

- If something else already writes the daemon's stdout/stderr into that same
  file - `jarvis start -d`, the launchd plist's `StandardOutPath`, a
  `StandardOutput=append:` in your own unit - the daemon detects it (it compares
  the inode behind fds 1 and 2 with the configured path) and does NOT install
  the in-process sink. You get the launcher's file, uncapped and unredacted, and
  the log says so at startup. That check exists because the two together are
  actively harmful: the sink caps by renaming a fresh file over the path, which
  would leave the launcher's descriptors appending to a deleted inode that grows
  forever and that `ls` cannot show.
- `jarvis logs -f` uses `tail -F`, and every compaction replaces the file, so
  `tail` reopens it and re-prints the whole window. With the defaults that is
  ~1 MiB of already-seen lines roughly every 256 KiB of new output. It is
  inherent to capping a single file in place (rotation and truncate-in-place
  make a tailer restart too). Raise `log_file_max_bytes` if it bothers you, or
  follow journald instead.
- Output from subprocesses that inherit the daemon's file descriptors reaches
  the terminal and journald but not this file.

### Package installs (pieces and the workflow engine)

Installing or uninstalling a piece from the library, the startup check that
re-installs the pieces when `node_modules` is gone, and building the workflow
engine (on first start, and again whenever an upgrade changes its
dependencies) all run `bun install`. They run it with a **sanitized environment**: only an
allowlist of variables (`PATH`, `HOME`, temp and locale settings, proxies,
CA bundles, registry URLs, bun and npm cache locations) reaches the install,
never the daemon's API keys or tokens. Lifecycle scripts are skipped
(`--ignore-scripts`). The cost: a native dependency that has no prebuilt
package for your platform, and would have built or downloaded its binary in
an install script, now fails when the piece loads, and there is no setting to
turn the scripts back on.

What that means for a private or authenticated registry:

- A registry **URL** set with `NPM_CONFIG_REGISTRY` / `BUN_CONFIG_REGISTRY`, in
  `~/.npmrc` or in `~/.bunfig.toml` still works.
- Registry **credentials** set in environment variables do not reach the
  install: `NPM_CONFIG_TOKEN`, `npm_config_token`, `BUN_CONFIG_TOKEN`, and any
  `${NPM_TOKEN}`-style reference inside `.npmrc` or `bunfig.toml` (bun sends
  it unexpanded, as literal text, so the registry answers 401). Write the
  token literally into `~/.npmrc` (`//registry.example.com/:_authToken=...`)
  or `~/.bunfig.toml` (`$XDG_CONFIG_HOME/.bunfig.toml` works too) instead.
  Bun does not read `NPM_CONFIG_USERCONFIG`, so pointing it at another file
  does not help either.
- Other install-time tuning variables are dropped as well, for example
  `ESBUILD_BINARY_PATH`.

A failed install says so in its error message. `HOME` is forwarded because
bun needs it, so anything readable under your home directory is still readable
to the install; the sanitizing keeps secrets out of the environment, it is not
a sandbox.

### Workflow network egress

Workflow steps reach the network under one rule: on a hosted install public
addresses only, on a self-hosted one also private ranges, and never loopback,
link-local, the cloud metadata addresses or the machine's own addresses
(details in [WORKFLOW_AUTOMATION.md](WORKFLOW_AUTOMATION.md)). The HTTP,
GraphQL, SMTP and SFTP steps check each connection themselves. Everything else
the workflow engine runs (other pieces' HTTP clients, a CODE step's `fetch`)
goes through an egress proxy the daemon runs on 127.0.0.1 for each engine,
which applies the same rule; a refusal shows in the daemon log as
`[egress-proxy] refused: ...`. Nothing needs configuring.

The proxy only sees code that honours `HTTP_PROXY` and `HTTPS_PROXY`. Raw
sockets, WebSockets and Bun's `node:http` without an agent do not, and a CODE
step can open them. On a hosted or shared machine, block the metadata
services at the network layer too, so no code the daemon's user runs can reach
them whatever it uses:

```bash
# For the user the daemon runs as (here: jarvis), on the host:
sudo iptables  -A OUTPUT -m owner --uid-owner jarvis -d 169.254.0.0/16 -j REJECT
sudo ip6tables -A OUTPUT -m owner --uid-owner jarvis -d fe80::/10 -j REJECT
```

In a container, apply the same to the container's network (a Docker network
policy, or the host firewall's `DOCKER-USER` chain for the container's
addresses). With AWS IMDSv2, a hop limit of 1 also keeps the metadata service
from answering inside containers.

### Commands, apps and the browser the assistant runs

`run_command`, apps the assistant launches and the local Chrome it drives
get your full environment (`PATH`, nvm and virtualenv
settings, `SSH_AUTH_SOCK`, `DISPLAY`, proxies, your own `GITHUB_TOKEN` or
`AWS_*`) **minus the daemon's own secrets**:

- every `JARVIS_*` variable except the settings the `jarvis` CLI reads
  (`JARVIS_HOME`, `JARVIS_PORT`, `JARVIS_SECRETS_DIR`, and so on), so
  `JARVIS_WORKFLOW_ENCRYPTION_KEY`, `JARVIS_GITHUB_TOKEN` and the provider
  keys releases before v0.7.0 read, such as `JARVIS_OPENAI_KEY`, are removed;
- `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and `NVIDIA_API_KEY`, the provider keys
  earlier releases read from the environment or told you to export. If you
  exported one of these for a CLI of your own and want the assistant to run
  that CLI, pass the key inside the command.

If the assistant runs `jarvis start`, `jarvis restart` or `jarvis update`
itself on an install no service manager runs (one you started with
`jarvis start -d`), the new daemon is started from the assistant's shell and
comes up without the secrets above. Restart from your own terminal to bring
them back.

Under systemd, `jarvis restart` and `jarvis update` go through the unit even
when the assistant runs them (see [Running under systemd](#running-under-systemd)),
so the restarted Jarvis gets the unit's environment, secrets included. Under
launchd there is no such routing: only a stop that ends in a SIGKILL is undone by
the launch agent, so a `jarvis restart` normally starts the daemon from the
calling shell's environment, and it stays a child of that shell until your next
login. `jarvis restart` prints a line saying so, and the way back is
`jarvis stop && launchctl kickstart -k gui/$(id -u)/ai.jarvis.daemon`.

If your workflow encryption key lives only in `JARVIS_WORKFLOW_ENCRYPTION_KEY`,
a daemon started from the assistant's shell uses a workflow key only if it is
provably that same key. It will not generate one, and it will not use a key
file that holds a different key, such as a leftover or another instance's. So
it cannot split your credentials: workflow credentials fail there until you
start Jarvis yourself with the key set, and the daemon logs a warning saying
so. An install whose key lives in a file is unaffected.

To tell "that same key" apart, the assistant's commands carry
`JARVIS_MODEL_EXEC_ENV_KEY`, a 16-character check value derived from the key
with scrypt. It cannot be turned back into the key, but it can confirm a guess,
so generate `JARVIS_WORKFLOW_ENCRYPTION_KEY` at random (`openssl rand -hex 32`)
rather than from a passphrase.

Like the install sanitizing above, this is environment hygiene, not a
sandbox. The commands run as the daemon's user, so they can still read the
daemon's `~/.jarvis` -- `read_file` and `list_directory` no longer will (see
[What the assistant cannot read](#what-the-assistant-cannot-read)), but a shell
is a shell. `/proc/<daemon pid>/environ` is the one route that IS closed, on
Linux, by the process hardening described above; do not count on it off Linux or
with `allow_process_inspection` set. Keeping a secret out of the daemon's
environment (the dashboard and keychain hold LLM keys) keeps it out of that file
either way, and nothing short of a sandbox keeps the daemon's files from what it
runs.

### The workflow engine's file sandbox

Workflow pieces and CODE steps run in the workflow engine, a Bun process the
daemon starts as its own user. On Linux the engine starts inside a Landlock
sandbox, and on macOS inside a `sandbox-exec` profile (#1154): it can read the engine and piece code, the CODE tree of the
flow version it runs and the system files a process needs, and write only a
private temporary directory. The rest of the data folder (the database, the
keychain, `.secrets.*`, `google-tokens.json`, `workflow-encryption.key`,
other flows' files) is out of its reach, and so is the daemon's
`/proc/<pid>/environ`. The CODE-step processes it starts inherit the same
rules. The full allow-list is in the "Trust model" section of
[WORKFLOW_AUTOMATION.md](WORKFLOW_AUTOMATION.md).

At boot the daemon logs what engines run under:

```
workflow engine sandbox: Landlock ABI 6 (prefer), launcher /app/sandbox-launcher/dist/jarvis-sandbox-linux-x64
```

or, when it cannot sandbox, `workflow engine sandbox: UNAVAILABLE ...` with
the reason, followed by a warning the first time an engine starts unsandboxed.

On macOS it needs nothing: `sandbox-exec` ships with the system, and the
first engine start checks that it works. What it needs on Linux:

- Linux 5.13 or later with `landlock` in the kernel's `lsm=` list (most
  distributions since 2022; check `cat /sys/kernel/security/lsm`). Linux 6.2
  or later also stops truncating files by path, and 6.12 or later also stops
  signals and abstract unix sockets that leave the sandbox.
- The launcher, a small static binary. The Docker image and the npm package
  ship it; a source install builds it with `bun run build:sandbox`, which
  needs Go. `JARVIS_SANDBOX_LAUNCHER` points at one kept elsewhere.
- Nothing else: no root, no extra container capability, no `--privileged`.
  Docker's default seccomp profile allows Landlock; a custom profile that
  blocks it reads as "no Landlock".

The setting, in `config.yaml` (a dashboard or settings save never changes it):

```yaml
workflows:
  sandbox: prefer   # prefer (default) | require | off
```

`prefer` sandboxes where it can and runs engines unsandboxed with a warning
where it cannot. `require` refuses to start an engine it cannot sandbox, so
runs fail with that reason instead; use it on a host where workflows run code
you did not write. `off` never sandboxes. `JARVIS_WORKFLOW_SANDBOX` sets the
same values when the file does not.

The sandbox is about files. A sandboxed engine still reaches the network as
the workflow egress rules allow, and a CODE step that opens raw sockets is not
filtered by them. On a hosted or shared machine, also block link-local
addresses (169.254.0.0/16 and fe80::/10, where cloud metadata services live)
for the daemon's user at the network layer, for example with a firewall rule
or the container network, rather than relying on the per-step checks alone.

### Where Jarvis keeps its files, and a read-only home

An instance that sets `JARVIS_HOME` starts with a read-only or missing `$HOME` (a container, a locked-down service account). With a normal, writable home it still uses some folders under `~/.jarvis`, as before:

- Custom web-app templates are read from `<data dir>/webapp-templates`. An earlier install's `~/.jarvis/webapp-templates` is still read when it exists, never written, and the data dir's copy of a template wins.
- Workflow run-log backups go to `<data dir>/workflow-logs`. A backup an earlier version wrote under `~/.jarvis/workflow-logs` is still read when its run resumes and removed with its run.
- Google tokens go to `<data dir>/google-tokens.json`, unless only `~/.jarvis/google-tokens.json` exists: that file keeps being used until you move it into the data dir (with the daemon stopped).
- The workflow engine's build cache, the pieces folder, the workflow files and CODE-step folders and the default site projects folder stay under `~/.jarvis` as before while that location can be written. When it cannot, and `JARVIS_HOME` is set, each moves inside the data dir (`<data dir>/cache`, `pieces`, `workflow-files`, `workflow-codes`, `projects`). A `sites.projects_dir` you set yourself is used as given.
- Template seeding never stops the daemon: a templates folder that cannot be created or read is skipped with a warning and the built-in templates load.

Not moved, and failing only when used with a read-only home: the controlled browser's profiles (`~/.jarvis/browser`), uploaded content (`~/.jarvis/content`), the dashboard window layout (`~/.jarvis/window-state.json`), and Bun's package cache (`~/.bun/install/cache`, used when a piece is installed; set `BUN_INSTALL_CACHE_DIR` to move it).

### Where the database lives

The database is `jarvis.db` in the data folder: `--data-dir` when `jarvis start`
is given one, else `JARVIS_HOME`, else `daemon.data_dir` in config.yaml, else
`~/.jarvis`. Set `daemon.db_path` to put it somewhere else; a relative
`db_path` is a file inside the data folder.

Before this, `jarvis start --data-dir <folder>` (or a `daemon.data_dir` with no
`db_path`) still kept the database at `~/.jarvis/jarvis.db`. Such an install
keeps working: when the data folder already has files in it but no
`jarvis.db`, and `~/.jarvis/jarvis.db` exists, Jarvis keeps using that file and says so at every
start and in `jarvis doctor`. Nothing is moved for you. To move it, stop
Jarvis, move `~/.jarvis/jarvis.db` (and `jarvis.db-wal` and `jarvis.db-shm`
next to it, if they exist) into the data folder, and start again. To keep it
where it is, set `daemon.db_path` to it. A data folder that does not exist yet
or is empty is a new install and gets its own `jarvis.db`.

`--data-dir` is a `jarvis start` flag, so the commands that open the database
without the daemon (`jarvis export`, `restore`, `doctor`, `enroll`, `sidecars`
and `revoke`) take it too: pass the same `--data-dir`. While the daemon is
running they use the folder it was started with when you leave it out;
`restore` needs the daemon stopped, so give it the flag. `jarvis uninstall`
removes `~/.jarvis` (or `JARVIS_HOME`) and never a `--data-dir` folder.

### Backup and restore

`jarvis export --out jarvis-backup.tar` is the backup. It is complete by
default: the database, the keys that decrypt it (the workflow encryption key,
the saved AI provider keys, device signing keys, Google tokens) and the list of
apps you installed from the Library. `--full` is accepted and means the same.
Because it holds plaintext keys, the archive file is written with mode 0600
(and a folder created for it with 0700). Keep it as private as the data
directory, and encrypt it before it leaves the machine.

The installed apps themselves are not in the archive, only the list. On the
first start after a restore Jarvis installs them again, which needs internet.

`jarvis export --no-secrets` leaves every key out, for an archive you want to
share. It cannot be restored into a working install when it holds saved
workflow connections.

`jarvis restore jarvis-backup.tar` needs the brain stopped. Before it touches
anything it checks the archive. It refuses, and changes nothing, when the
archive holds saved connections that neither its own key nor, for an archive
without a key, the key already on this machine opens. `--allow-missing-keys`
overrides that for a key you supply another way. It also refuses an
installed-apps list that the Library could not have written. When it finishes it says what came back and what you still have
to do, such as adding AI provider keys, connecting devices again, or reinstalling
Library apps your workflows use that the backup did not list. Run logs and
uploaded files are not part of the archive.

### Workflow credential encryption

Workflow connection credentials (`app_connection.value`) are encrypted with
AES-256-GCM. The key comes from `JARVIS_WORKFLOW_ENCRYPTION_KEY` (64 hex
characters), else `JARVIS_WORKFLOW_ENCRYPTION_KEY_FILE`, else
`<data dir>/workflow-encryption.key` (created 0600 on first use). Source of
truth: `src/workflows/db/encryption.ts`.

What this protects: a database file or archive that travels without the key.
It does not protect against anyone who can read the data directory, since on a
default install the key sits beside the database. Losing the key is
unrecoverable. `jarvis export` includes the key file; a key supplied only
through the environment is never captured, so escrow it separately.

New writes use the row-bound `enc1a:` envelope: the ciphertext authenticates
only against the row identity it was written for (`id`, `project_id`,
`piece_name`, `external_id`), so copying a value to another row fails to
decrypt. Reads still accept older `enc1:` values and legacy plaintext rows,
which releases v0.6.0 through v0.13.7 wrote.

`scripts/migrate-native-credentials.ts` converts existing rows offline, from a
source checkout. Its modes:

- `inventory`: read-only counts; needs no key.
- `bind`: re-wraps plaintext and `enc1:` rows as `enc1a:`. Reverse it with
  `rollback-binding`.
- `apply` / `rollback`: the older plaintext to `enc1:` conversion and its
  reversal. `rollback` restores plaintext.

Before any write mode, back up the database with a consistent SQLite snapshot
(copying only `jarvis.db` can miss data still in its WAL), confirm the key the
deployment actually uses, and stop the daemon and its supervisor; the script
holds the daemon and data-directory locks and refuses to run beside a live
daemon. Pass the existing key with `--key-file` or by inheriting
`JARVIS_WORKFLOW_ENCRYPTION_KEY`, never both; the script never generates or
rotates a key. Write modes take `--recovery <new file>`: an encrypted journal
(mode 0600) that is written before any row changes and lets the matching
rollback restore the exact original values. Keep it and the key until you are
sure the conversion is good. All rows convert in one transaction, so a failure
changes nothing.

```sh
bun scripts/migrate-native-credentials.ts inventory --db <jarvis.db>
bun scripts/migrate-native-credentials.ts bind --db <jarvis.db> --data-dir <data dir> \
  --deployment-version <deployed commit or version> --recovery <new journal path>
```

Run the script with `--help` for the full usage. Conversion re-encrypts
live values only; old SQLite pages, WAL files, snapshots and earlier backups
can still hold plaintext, so restrict and encrypt them.

After `bind`, set `JARVIS_REQUIRE_ENCRYPTED_CREDENTIALS=1` to refuse plaintext
rows. The daemon refuses to start with it set while any readable plaintext row
remains; unsetting it undoes that and changes no data.

## Building the image from source

Most people want the published image (`ghcr.io/vierisid/jarvis`, see the
README). To build one from a checkout instead:

```sh
docker build --build-arg VERSION=0.0.0-dev -t jarvis:local .
```

`VERSION` is required and has no default. It is stamped into the image's
`package.json`, which is the version the running brain reports. Release builds
pass the tag's version; for a local image any semver will do, such as
`0.0.0-dev`. Without it the build stops with
`VERSION build-arg is required and was empty`. There is deliberately no
default: a release build that lost the flag would otherwise publish an image
whose version does not match its tag.

**`apt-get update` fails with `Temporary failure resolving 'deb.debian.org'`.**
The build container cannot reach a DNS server (apt retries for a few minutes
before it gives up). This is a host setup issue, and
it is common on desktop Linux (Ubuntu, Fedora, Arch) where `/etc/resolv.conf`
points at the systemd-resolved stub (`nameserver 127.0.0.53`), which is not
reachable from Docker's default bridge network. Either build on the host's
network:

```sh
docker build --network=host --build-arg VERSION=0.0.0-dev -t jarvis:local .
```

or give Docker a resolver it can reach in `/etc/docker/daemon.json` (your
router or any DNS server you trust), then restart Docker. This applies to every
container, not only builds:

```json
{ "dns": ["192.168.1.1"] }
```

## Day-to-day commands

These are commands of the **brain CLI**:

```bash
jarvis status              # Check the running brain
jarvis doctor              # Check environment and connectivity
jarvis logs -f             # Follow the log written by jarvis start -d
jarvis restart             # Restart the brain with the same mode (-d or not), port and options
jarvis stop                # Stop the brain
jarvis autostart           # Install a login service on Linux or macOS
jarvis autostart --status  # Inspect that service
jarvis update              # Update a Bun global or install-script installation
jarvis export --out jarvis-backup.tar  # Complete backup: data, keys, installed apps. Written 0600, keep it private
jarvis restore jarvis-backup.tar       # Restore a backup (stop the brain first)
jarvis enroll "<name>"     # Mint an enrolment token for a desktop app
jarvis sidecars            # List the enrolled desktop apps
jarvis uninstall           # Remove the brain AND delete all its data in ~/.jarvis
```

> **Warning:** `jarvis uninstall` deletes `~/.jarvis` (or `JARVIS_HOME`): memory, conversations, workflows, and stored credentials. This includes developer checkouts, where the checkout itself is left in place. Run `jarvis export` first if you might want the data back. The archive holds your keys, so keep it private (see [backup and restore](#backup-and-restore)). It does not remove desktop apps. In Docker it is refused; remove the container (and optionally the `jarvis-data` volume) on the host instead.

`jarvis start -d` writes to `~/.jarvis/logs/jarvis.log`. For a service or container, use `journalctl` or `docker logs jarvis`, respectively. See [running under systemd](#running-under-systemd) and [logs](#logs) for service lifecycle, updates, and logging. Docker images and developer checkouts are updated outside `jarvis update`.

## Quick reference

| | Single machine | LAN via IP | VPS + domain |
|---|---|---|---|
| TLS needed | no | no (with tradeoffs) | yes, via reverse proxy |
| `public_url` | not needed | `http://<ip>:3142` (explicit scheme) | `https://your.domain` |
| Voice / mic in dashboard | yes | no (secure-context gated) | yes |
| Tokens on the wire | loopback only | cleartext on your LAN | encrypted |
| Sidecar URL in tokens | `ws://localhost:3142` | `ws://<ip>:3142` | `wss://your.domain` |

## Health checks

`GET /health` is unauthenticated and safe to point uptime monitors at. It
works over the unix socket too, e.g.
`curl --unix-socket /run/jarvis/jarvis.sock http://localhost/health`.

## A missing, empty or damaged database

Jarvis never quietly replaces its database.

- **At start.** If `jarvis.db` is missing or empty but the data folder, or the
  folder `daemon.db_path` points into, still has saved state (a non-empty
  `workspace-id`, `.secrets.enc`, `.secrets.key` or `workflow-encryption.key`, the
  keys in `sidecar-keys/`, or a leftover `jarvis.db-wal`), `jarvis start` stops and
  says so, instead of starting empty and locking out every enrolled device. Bring
  the data back with `jarvis restore <your-backup-file>`. To start over on purpose,
  run `jarvis start --new-database` (or set `JARVIS_ALLOW_NEW_DATABASE=1` for a
  service, and remove it again after that start).
  `jarvis enroll`, `sidecars` and `revoke` apply the same check. A folder with no
  saved state is a new install and starts normally.
- **A damaged file.** A file SQLite cannot read is reported as damaged, with the
  restore command. Jarvis never rewrites it.
- **While running.** Jarvis watches the file it opened. If it is deleted,
  emptied or replaced, `/api/health` reports `database.connected: false` with a
  `problem`, every HTTP API write (anything but GET) is refused with 503 and
  `code: "database_lost"`, the workflow worker claims no jobs, and Pause and Kill
  keep working. Chat over the WebSocket and background work that is already
  running are not stopped. Only a restart clears it; the running process cannot
  tell which copy is right.
- **`jarvis doctor`** checks the database file itself (read-only integrity
  check) and never creates it.

## Start-up refusals

`jarvis start` checks two things before it boots anything, and says plainly which one failed.

- **The port is busy.** The check takes a moment, before the database or any service starts. The message names the port, says another program (possibly a Jarvis with a different data folder) is listening on it, gives the command that shows which one (`lsof -nP -iTCP:<port> -sTCP:LISTEN`, or `netstat -ano | findstr :<port>` on Windows), and suggests a free port: `jarvis start --port <N>`, `JARVIS_PORT`, or `daemon.port`. Do not reach for `jarvis stop` here: with no Jarvis running for this data folder it clears the port by stopping whatever program listens on it. A port taken after that check gets the same message rather than a raw bind error.
- **The data folder cannot be written.** A read-only folder, a full disk or the wrong owner stops the start with "Jarvis cannot write to its data folder" and the cause. "JARVIS is already running" means only that another daemon holds the lock for this data folder, and the message names the folder; stop it with `jarvis stop`. In a container the message says another Jarvis, most likely another container on the same volume, is using the folder: `jarvis stop` cannot reach that one, so stop that container (`docker stop <name>`) or give this one its own volume. `jarvis start -d` and `jarvis logs` use the same wording.
