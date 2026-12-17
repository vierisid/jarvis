<div align="center">

<img src="docs/assets/readme/pillow-symbol.svg" alt="" width="72">

# Pillow

**The AI assistant that lives at the top of your screen.**

Pillow sees the work you need to do, offers to do it, and starts when you say yes.

<a href="https://pllow.ai"><img src="docs/assets/readme/hero-loop.webp" alt="The Pillow notch at the top of a Mac screen: the person circles the sales numbers and says &quot;Email these numbers to Vieri&quot;" width="800"></a>

[![CI](https://github.com/vierisid/jarvis/actions/workflows/test.yml/badge.svg)](https://github.com/vierisid/jarvis/actions/workflows/test.yml)
[![npm](https://img.shields.io/npm/v/@usejarvis/brain?label=brain)](https://www.npmjs.com/package/@usejarvis/brain)
[![License](https://img.shields.io/badge/license-source--available-blue)](LICENSE)

[Website](https://pllow.ai) | [Download](https://pllow.ai/download/) | [Docs](https://pllow.ai/docs/introduction/) | [Discord](https://discord.gg/ytG2PHQ6rW)

</div>

Pillow is an AI assistant for Windows and macOS. It lives in the notch, a small shape at the top centre of your screen. You hold two keys and speak, and it works in your browser, your apps and your files. It notices what you missed, offers to help, and asks before it acts.

Pillow has two parts. The **brain** keeps your memory, conversations and workflows running. The **desktop app**, also called the sidecar, runs on each of your computers, draws the notch and lets Pillow use that computer. Use a [hosted plan](https://pllow.ai/pricing/) or run the brain yourself.

> **Pillow used to be called Jarvis.** The rename is in progress, so some commands and paths still use the old name: the command is `jarvis`, the npm packages are `@usejarvis/...`, the data directory is `~/.jarvis`, the macOS app is `Jarvis.app`, and the environment variables start with `JARVIS_`. The commands below are the real ones.

[What you can do](#what-you-can-do) | [Get started](#get-started) | [Development](#development) | [Privacy and control](#privacy-and-control) | [Docs](#documentation-and-community)

## What you can do

Use the notch at the top of your screen. It is the main way to use Pillow. The dashboard is for settings and the occasional change.

<table>
<tr>
<td width="50%"><a href="https://pllow.ai"><img src="docs/assets/readme/ask.webp" alt="The notch shows a spreadsheet it found, with Open it, Chart Q3 and Summarise it"></a><br><sub><b>Hold the keys and ask.</b> It finds what you mean and offers what to do next.</sub></td>
<td width="50%"><a href="https://pllow.ai"><img src="docs/assets/readme/circle.webp" alt="Circling numbers on screen and asking Pillow to email them"></a><br><sub><b>Circle anything</b> and say what you want done with it.</sub></td>
</tr>
<tr>
<td width="50%"><a href="https://pllow.ai"><img src="docs/assets/readme/reply.webp" alt="The notch shows a drafted reply to an email, with Enter to send and Esc"></a><br><sub><b>It notices what you missed</b> and drafts the reply. Enter sends it.</sub></td>
<td width="50%"><a href="https://pllow.ai"><img src="docs/assets/readme/undo.webp" alt="The notch shows Sending the deck to the whole team, with Esc to undo"></a><br><sub><b>It does the work and shows it.</b> Esc takes it back.</sub></td>
</tr>
</table>

- **Hold the talk keys and speak.** Hold Ctrl + Win (Mac: Ctrl + Option), speak, and let go. Or tap the yes keys and type. Pillow uses the same agent, tools and approvals as everywhere else, shows what it is doing one line at a time, and answers in one line or a short sheet. It answers in writing; nothing is spoken back. Esc stops it.
- **It sees what you are on.** The notch shows the app in front of you. Its eyes turn away at password fields and banks, and close for apps on your "never watch" list or when you tell it to sleep. That is decided on your computer, before anything is captured.
- **Circle anything and say what you want.** Hold the talk keys, click or draw around something on your screen, and talk. You can also drop a file on the notch and ask about it, or ask where something is.
- **It notices what you missed.** Pillow checks your mail by itself, through a connected account or in its own browser. When someone is waiting for your reply, it drafts one. You read it with one key and send it with another.
- **It takes over the jobs you keep repeating.** Do a job twice by hand and Pillow offers to do the rest, or say "Watch me" and show it once. It works on your own screen where you can see it, Esc stops it, and what can be taken back has Undo. A job can also run at a set time each week.
- **It keeps an eye on things.** "Tell me when Sam replies" keeps a watch until it happens. Pillow can follow up on a job until it is done, and you can turn a repeated job into an agent with a name. In the morning it shows what was done while you were away.
- **It listens to a call when you say yes.** It writes the call down, then gives you the action points and a drafted follow-up.
- **It speaks up only at the right moment.** A line you did not ask for waits until your hands have been still for a few seconds, and nothing arrives in your quiet hours (22:00 to 07:00 unless you change them). Everything else waits in a count on the notch.
- **You decide what it may do.** Approvals show on the notch: the yes keys say yes, Esc says no. After a yes there is a short moment to take it back with Esc. Payments are approved only on the dashboard. Press Esc twice, or say "pause", to stop everything.
- **It works with the tools you already use.** Connect your apps and build workflows that run on a schedule or an event, with fixed steps for the repeatable parts and AI for the parts that need judgement. Edit them in chat or on the dashboard's visual canvas.
- **Away from your laptop,** write to Pillow on Telegram or Discord. Enable a channel in Settings and list the user IDs allowed to talk to it. The first ID is the owner and the only one who gets tools and approvals, in a private chat with the bot; everyone else, and every group or server channel, gets guest answers. An enabled channel with an empty allow-list is not started.
- **Choose your models.** Self-hosted setups support Anthropic, OpenAI, Gemini, OpenRouter, Ollama and OpenAI-compatible endpoints. Set providers and model routing in Settings.

The first time you start Pillow, the notch walks you through day one: the keys, what it may watch, setting up an AI, and signing in to your mail and calendar. Both key pairs can be changed per computer in the desktop app's settings.

The notch runs on Windows and macOS. On macOS, drawing around things and keeping Esc from the app in front need the Accessibility permission. The Linux desktop app connects to the brain and lets Pillow use that computer, but has no notch. See the [notch guide](docs/notch/README.md) for exactly what it does and its limits.

## Get started

### Hosted plans

[Download Pillow](https://pllow.ai/download/), install the desktop app, and follow its sign-in and setup. A hosted plan includes the brain, updates and an AI allowance, and your desktop app connects to it. See the [plans and trial terms](https://pllow.ai/pricing/).

On Windows the installer is `Pillow-Setup.exe` (also still published as `Jarvis-Setup.exe`), and the installed app is `pillow.exe`.

### Self-host the brain

The brain runs on **Linux, macOS, or WSL2**, or in **Docker**. The desktop app has builds for **Windows, macOS, and Linux**. On Windows, run the brain in WSL2 or Docker and use the native Windows desktop app.

You provide the infrastructure and model access. A native brain install needs [Bun](https://bun.sh) **1.3.11 or later**; Bun does not enforce this on `bun install -g`, so run `bun upgrade` first if yours is older. Linux also needs libc development headers, such as `libc6-dev` on Debian/Ubuntu.

**1. Install and start the brain.**

```bash
bun install -g @usejarvis/brain
jarvis start -d --no-open
jarvis enroll "my-desktop"
```

Instead of Bun's global install you can use the install script, which installs Bun if missing (or upgrades an older one) and the libc headers, clones the repository under `~/.jarvis/daemon`, and links the `jarvis` command (macOS, Linux, and WSL only):

```bash
curl -fsSL https://raw.githubusercontent.com/vierisid/jarvis/main/install.sh | bash
```

`jarvis enroll` prints a device enrollment token. Keep it private: it grants access to your brain. If you used the install script, run `jarvis start -d` and then `jarvis enroll "my-desktop"` yourself: the script does not enroll a device, and opening `http://localhost:3142` before enrolling shows a 401 page.

**2. Connect the desktop app.**

Install the desktop app with the installer from [Download](https://pllow.ai/download/), or download the archive for your operating system from [GitHub Releases](https://github.com/vierisid/jarvis/releases) (macOS archives contain `Jarvis.app`). Launch it and paste the enrollment token into its connect window. It saves the connection for future launches. The desktop app is also published to npm as `@usejarvis/sidecar` (`bun install -g @usejarvis/sidecar`).

On Linux or Windows you can also launch the extracted binary with the token:

```bash
./jarvis --token '<enrollment-token>'
```

The brain CLI and the sidecar binary are both named `jarvis`. Use the desktop launcher or the explicit sidecar path (`./jarvis`, or `pillow.exe` for the installed Windows app) to tell them apart.

The desktop app is versioned separately from the brain and updates itself to the version your brain ships with, never newer. You get a prompt at startup, a tray item, and an **Update** button in **Settings -> Sidecar**. If a desktop app is too old for the brain (**Update required**), the brain refuses the connection; the app keeps running, offers the update, and retries every 30 minutes. See the [sidecar guide](sidecar/README.md) for details.

**3. Complete setup.**

Follow the setup to choose a model provider and introduce your work; the notch then takes you through day one. The brain serves on port **3142** by default, but opening `http://localhost:3142` alone does not sign you in: access normally comes through the enrolled desktop app.

For a brain on another computer, set `daemon.public_url` to its reachable address **before enrolling devices**. Use HTTPS for a public deployment. The [self-hosting guide](docs/SELF_HOSTING.md) covers LAN and VPS setups, reverse proxies, enrollment troubleshooting, and setup without a sidecar.

### Docker

```bash
docker run -d --name jarvis \
  -p 127.0.0.1:3142:3142 \
  -v jarvis-data:/data \
  ghcr.io/vierisid/jarvis:latest

docker exec jarvis jarvis enroll "my-desktop"
```

This exposes the brain only on the Docker host's loopback interface and keeps its data in the `jarvis-data` volume. Connect the desktop app and complete setup as above. For remote devices, configure the public URL and proxy described in the [self-hosting guide](docs/SELF_HOSTING.md). To build the image yourself, see [Building the image from source](docs/SELF_HOSTING.md#building-the-image-from-source).

Docker does not reach the host desktop. Install the desktop app on each computer where Pillow should use local apps and files.

### Running and configuring the brain

Everyday brain commands (status, logs, restart, autostart, update, backup and restore, uninstall), services and logging are in the [self-hosting guide](docs/SELF_HOSTING.md). Deployment settings are described in the [configuration reference](config.example.yaml); model providers, connected accounts and Authority rules are set in the dashboard. Note that `jarvis uninstall` deletes `~/.jarvis` with all your data, so run `jarvis export` first if you might want it back.

## Development

Use Bun 1.3.11 or later; CI pins the exact version in its [setup action](.github/actions/bun-setup/action.yml). Node.js is also needed by the package's install script. Go and platform-specific native libraries are needed only when building the sidecar; see its [build instructions](sidecar/README.md#building).

```bash
git clone https://github.com/vierisid/jarvis.git
cd jarvis
bun install --frozen-lockfile
bun run build:ui
bun run dev             # Hot-reload daemon
```

Use the enrollment flow above to reach the dashboard. From a source checkout, run brain CLI commands as `bun run bin/jarvis.ts <command>`, for example `bun run bin/jarvis.ts enroll "dev-desktop"`.

```bash
bun run build:ui            # Rebuild the dashboard and the notch page
bun run build:workflows     # Rebuild pieces and the workflow engine after changes
bun run test               # Run the test suite with its preload
bunx tsc --noEmit           # Type-check
```

This repository holds the brain, the dashboard, the notch, the workflow runtime and the desktop app. Before contributing, read the relevant subsystem documentation and keep changes focused: the [notch guide](docs/notch/README.md) for the notch, and the [workflow architecture guide](docs/WORKFLOW_AUTOMATION.md) for workflows. For workflow pieces, follow the [piece verification checklist](docs/PIECE_VERIFICATION.md) and the [vendored upstream notes](src/workflows/activepieces/UPSTREAM.md). Repository hooks run policy checks, related tests, and type-checking; CI runs the broader suite.

## Privacy and control

Pillow can read and act in the services and devices you connect. Review device capabilities and app permissions, then set Authority rules for actions that should be allowed, need your yes, or be blocked. Workflow Authority coverage depends on the integration; the [workflow guide](docs/WORKFLOW_AUTOMATION.md#workflow-effects-now-pass-an-authority-boundary) explains governed effects and community pieces.

Enabled awareness can include screen, clipboard, and other device activity. Relevant context is sent to the brain and may be sent to your configured AI providers. On the notch, the eyes show when Pillow is looking: they turn away at password fields and banks, and close for apps you tell it never to watch. Self-hosting gives you control over where the brain runs; provider and integration choices decide where data goes. Turning off brain-side awareness does not itself stop device capture: review the desktop app's capture and observer settings too.

Usage telemetry is enabled by default and has **separate brain and sidecar controls**:

| Component | Collected metrics | Opt out |
| --- | --- | --- |
| Brain | Hashed installation ID, version, install method, OS/architecture | `telemetry.enabled: false` in `~/.jarvis/config.yaml`, `JARVIS_TELEMETRY=0`, or `DO_NOT_TRACK=1` |
| Desktop app | Hashed device and brain IDs, version, install method, platform, coarse OS/timezone information, connection state, and available capabilities | Privacy settings, `telemetry.enabled: false` in `~/.jarvis/sidecar.yaml`, or `JARVIS_SIDECAR_TELEMETRY=0` |

These usage pings do not contain conversations, API keys, files, or screen contents. Disabling brain telemetry does not disable desktop telemetry. See [Telemetry and Privacy](docs/TELEMETRY.md) for details.

An approved action that a restart interrupted before it finished shows up in Authority as unresolved: it is never rerun on its own, and you decide whether to run it once or close it. Pause holds actions until you resume; Kill also stops running tasks.

Report security vulnerabilities privately to [team@usejarvis.dev](mailto:team@usejarvis.dev).

## Documentation and community

- [User documentation](https://pllow.ai/docs/introduction/) - product guides.
- [The notch](docs/notch/README.md) - what the notch does, its keys, and its limits.
- [Self-hosting](docs/SELF_HOSTING.md) - setup, networking, commands, services, and operations.
- [Workflow architecture](docs/WORKFLOW_AUTOMATION.md) - runtime and contributor reference.
- [Piece library](src/workflows/pieces-library/README.md) - curated integrations and installation.
- [Memory vault](docs/VAULT_EXTRACTOR.md) - knowledge extraction and persistence.
- [Desktop app](sidecar/README.md) - building, running, and platform requirements.
- [GitHub Issues](https://github.com/vierisid/jarvis/issues) - bugs and feature requests.
- [Discord](https://discord.gg/ytG2PHQ6rW) - help, discussion, and workflow ideas.

## License

Pillow (formerly Jarvis) is source-available under the [Jarvis Source Available License 2.0](LICENSE), based on RSALv2. See the license for permitted uses and restrictions, and [Third-Party Notices](THIRD_PARTY_NOTICES.md) for bundled components and their licenses.
