import React, { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import type {
  STTProvider,
  SettingsHook,
} from "../useSettingsData";
import { allowedFieldText, allowedToSend, parseDiscordIds, parseTelegramIds } from "./channel-ids";
import { settingsFocusFromHref } from "../../../shell/settings-tab-request";
import { ownerNotice, recipientNotice } from "./channel-recipient";


// #908: an enabled channel needs at least one ID; only listed users may
// message the bot. #909/#916: the first ID is the channel's owner, the only
// one answered with the owner's tools and context, sent approval requests and
// notifications, and able to approve or deny. Everyone else is a guest.
export const ALLOW_LIST_HINT =
  "Only the people listed here can message the bot, and an enabled channel needs at least one. Put your own ID first: the first ID is the channel's owner. Only the owner is answered with your tools and what Pillow knows about you; anyone else listed chats with a plain assistant that has neither. Approval requests and notifications go only to the owner's direct messages with the bot (never a group), once the owner has messaged the bot, and only the owner can approve or deny from here. In a group or server channel the owner's answers, which can include what Pillow knows about you, are seen by everyone there.";

/**
 * Entries of the saved allow-list the daemon ignores, and why (#883). A
 * hand-edited value that names nobody otherwise shows only as a bot that never
 * answers.
 */
function AllowListProblems({ problems }: { problems?: string[] }) {
  if (!problems || problems.length === 0) return null;
  return (
    <div className="v2-set__hint v2-set__hint--warn" role="status">
      Some saved IDs are ignored:
      <ul>
        {problems.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </div>
  );
}

/** Which saved ID owns the channel, or why none does (#916). */
function OwnerNotice({ notice }: { notice: { text: string; warn: boolean } | null }) {
  if (!notice) return null;
  return (
    <div className={notice.warn ? "v2-set__hint v2-set__hint--warn" : "v2-set__hint"} role="status">
      {notice.text}
    </div>
  );
}

/** A connected channel with nowhere to send approval requests (#890). */
function RecipientNotice({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div className="v2-set__hint v2-set__hint--warn" role="status">
      {text}
    </div>
  );
}

export function ChannelsTab({
  data,
  onToast,
}: {
  data: SettingsHook;
  onToast: (text: string, tone?: "ok" | "warn") => void;
}) {
  const { channelStatus, channelCfg, sttCfg } = data;

  // A link can ask for speech-to-text to be what is in view
  // (`?settingsFocus=stt`): it is the third part of a long tab, below two
  // chat channels a person who wants to be heard never asked about. Once per
  // opening, and only when the part is on the page.
  const sttSection = useRef<HTMLElement | null>(null);
  const sttShown = useRef(false);
  useEffect(() => {
    if (sttShown.current || !sttSection.current || typeof window === "undefined" || settingsFocusFromHref(window.location.href) !== "stt") return;
    sttShown.current = true;
    sttSection.current.scrollIntoView({ block: "start" });
  });

  // Telegram form
  const [tgToken, setTgToken] = useState("");
  const [tgAllowed, setTgAllowed] = useState("");

  // Discord form
  const [dcToken, setDcToken] = useState("");
  const [dcAllowed, setDcAllowed] = useState("");
  const [dcGuild, setDcGuild] = useState("");

  // STT form
  // Held per provider: an OpenAI key typed before switching to Groq must not
  // be saved as, and sent to, Groq (#1066).
  const [sttKeyByProvider, setSttKeyByProvider] = useState<Record<string, string>>({});
  const sttKeyProvider = sttCfg?.provider ?? "";
  const sttKey = sttKeyByProvider[sttKeyProvider] ?? "";
  const setSttKey = (value: string) => setSttKeyByProvider((keys) => ({ ...keys, [sttKeyProvider]: value }));
  const [sttEndpoint, setSttEndpoint] = useState("http://localhost:8080");
  const [sttServerType, setSttServerType] = useState("whisper_cpp");


  // Seed editable fields from the server config. Depend on the primitive
  // *values*, not the `channelCfg`/`sttCfg` objects: those get a fresh
  // reference on every 10s settings poll, so depending on the object would
  // re-seed (and clobber in-progress typing) on each poll. Value deps only
  // re-fire when the server value actually changes (e.g. after a save).
  const tgAllowedServer = allowedFieldText(channelCfg?.telegram);
  const dcAllowedServer = allowedFieldText(channelCfg?.discord);
  const dcGuildServer = channelCfg?.discord.guild_id ?? "";

  useEffect(() => {
    if (!channelCfg) return;
    setTgAllowed(tgAllowedServer);
    setDcAllowed(dcAllowedServer);
    setDcGuild(dcGuildServer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tgAllowedServer, dcAllowedServer, dcGuildServer]);

  useEffect(() => {
    if (sttCfg?.local_endpoint) setSttEndpoint(sttCfg.local_endpoint);
    if (sttCfg?.local_server_type) setSttServerType(sttCfg.local_server_type);
  }, [sttCfg?.local_endpoint, sttCfg?.local_server_type]);

  return (
    <div>
      {/* Telegram */}
      <section className="v2-set__section">
        <div className="v2-set__section-head">
          <div>
            <h3 className="v2-set__section-title">Telegram</h3>
            <div className="v2-set__section-sub">
              Bot via @BotFather. Changes apply when saved.
            </div>
          </div>
          <span className={"v2-set__chip " + (channelStatus?.channels.telegram ? "v2-set__chip--ok" : "")}>
            {channelStatus?.channels.telegram ? "Connected" : "Disconnected"}
          </span>
        </div>

        <label className="v2-set__toggle-row">
          <button
            type="button"
            className="v2-set__toggle"
            data-checked={!!channelCfg?.telegram.enabled}
            aria-checked={!!channelCfg?.telegram.enabled}
            role="switch"
            onClick={async () => {
              const r = await data.setTelegram({
                enabled: !channelCfg?.telegram.enabled,
              });
              onToast(r.message, r.ok ? "ok" : "warn");
            }}
          />
          <span>Enable Telegram</span>
          {channelCfg?.telegram.has_token && (
            <span className="v2-set__chip" style={{ marginLeft: "auto" }}>
              token configured
            </span>
          )}
        </label>

        <div className="v2-set__field">
          <label className="v2-set__field-label">Bot token</label>
          <input
            className="v2-set__input"
            type="password"
            placeholder="leave empty to keep existing"
            value={tgToken}
            onChange={(e) => setTgToken(e.target.value)}
          />
        </div>
        <div className="v2-set__field">
          <label className="v2-set__field-label">Allowed user IDs (comma-separated)</label>
          <input
            className="v2-set__input"
            type="text"
            value={tgAllowed}
            onChange={(e) => setTgAllowed(e.target.value)}
          />
          <div className="v2-set__hint">{ALLOW_LIST_HINT}</div>
          <AllowListProblems problems={channelCfg?.telegram.allowed_users_problems} />
          <OwnerNotice notice={ownerNotice(channelCfg?.telegram)} />
          <RecipientNotice text={recipientNotice("Telegram", channelStatus?.recipients?.telegram)} />
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button
            type="button"
            className="v2-set__btn v2-set__btn--primary"
            onClick={async () => {
              const allowed = parseTelegramIds(tgAllowed);
              if (!allowed.ok) {
                onToast(allowed.message, "warn");
                return;
              }
              const r = await data.setTelegram({
                bot_token: tgToken || undefined,
                allowed_users: allowedToSend(allowed.ids, tgAllowed, !!channelCfg),
              });
              if (r.ok) setTgToken("");
              onToast(r.message, r.ok ? "ok" : "warn");
            }}
          >
            Save Telegram
          </button>
        </div>
      </section>

      {/* Discord */}
      <section className="v2-set__section">
        <div className="v2-set__section-head">
          <div>
            <h3 className="v2-set__section-title">Discord</h3>
            <div className="v2-set__section-sub">
              Bot via discord.com/developers. Enable Message Content Intent. Changes apply when saved.
            </div>
          </div>
          <span className={"v2-set__chip " + (channelStatus?.channels.discord ? "v2-set__chip--ok" : "")}>
            {channelStatus?.channels.discord ? "Connected" : "Disconnected"}
          </span>
        </div>

        <label className="v2-set__toggle-row">
          <button
            type="button"
            className="v2-set__toggle"
            data-checked={!!channelCfg?.discord.enabled}
            aria-checked={!!channelCfg?.discord.enabled}
            role="switch"
            onClick={async () => {
              const r = await data.setDiscord({
                enabled: !channelCfg?.discord.enabled,
              });
              onToast(r.message, r.ok ? "ok" : "warn");
            }}
          />
          <span>Enable Discord</span>
          {channelCfg?.discord.has_token && (
            <span className="v2-set__chip" style={{ marginLeft: "auto" }}>
              token configured
            </span>
          )}
        </label>

        <div className="v2-set__field">
          <label className="v2-set__field-label">Bot token</label>
          <input
            className="v2-set__input"
            type="password"
            placeholder="leave empty to keep existing"
            value={dcToken}
            onChange={(e) => setDcToken(e.target.value)}
          />
        </div>
        <div className="v2-set__field">
          <label className="v2-set__field-label">Allowed user IDs (comma-separated)</label>
          <input
            className="v2-set__input"
            type="text"
            value={dcAllowed}
            onChange={(e) => setDcAllowed(e.target.value)}
          />
          <div className="v2-set__hint">{ALLOW_LIST_HINT}</div>
          <AllowListProblems problems={channelCfg?.discord.allowed_users_problems} />
          <OwnerNotice notice={ownerNotice(channelCfg?.discord)} />
          <RecipientNotice text={recipientNotice("Discord", channelStatus?.recipients?.discord)} />
        </div>
        <div className="v2-set__field">
          <label className="v2-set__field-label">Guild ID (optional, restrict to one server)</label>
          <input
            className="v2-set__input"
            type="text"
            value={dcGuild}
            onChange={(e) => setDcGuild(e.target.value)}
          />
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button
            type="button"
            className="v2-set__btn v2-set__btn--primary"
            onClick={async () => {
              const allowed = parseDiscordIds(dcAllowed);
              if (!allowed.ok) {
                onToast(allowed.message, "warn");
                return;
              }
              const r = await data.setDiscord({
                bot_token: dcToken || undefined,
                allowed_users: allowedToSend(allowed.ids, dcAllowed, !!channelCfg),
                // An emptied field sends null, which clears the saved guild;
                // undefined is dropped by JSON and keeps it (#913). Before the
                // config has loaded the field is empty unseen, so keep it then.
                guild_id: dcGuild.trim() !== "" ? dcGuild.trim() : channelCfg ? null : undefined,
              });
              if (r.ok) setDcToken("");
              onToast(r.message, r.ok ? "ok" : "warn");
            }}
          >
            Save Discord
          </button>
        </div>
      </section>

      {/* STT */}
      <section className="v2-set__section" ref={sttSection} data-settings-focus="stt">
        <div className="v2-set__section-head">
          <div>
            <h3 className="v2-set__section-title">Voice Transcription (STT)</h3>
            <div className="v2-set__section-sub">
              Enables voice messages on Telegram and Discord.
            </div>
          </div>
        </div>

        <div className="v2-set__field">
          <label className="v2-set__field-label">Provider</label>
          <div style={{ display: "flex", gap: "var(--s-2)", alignItems: "center" }}>
            <select
              className="v2-set__select"
              value={sttCfg?.provider ?? "openai"}
              onChange={async (e) => {
                const r = await data.setSTTProvider(e.target.value as STTProvider);
                onToast(r.message, r.ok ? "ok" : "warn");
              }}
            >
              {sttCfg?.usejarvis_available && (
                <option value="usejarvis">Pillow AI (included)</option>
              )}
              <option value="openai">OpenAI Whisper</option>
              <option value="groq">Groq Whisper</option>
              <option value="sarvam">Sarvam AI</option>
              <option value="local">Local Whisper (whisper.cpp)</option>
            </select>
            {sttCfg?.usejarvis_available && sttCfg?.provider !== "usejarvis" && (
              <button
                type="button"
                className="v2-set__btn v2-set__btn--icon"
                title="Reset to your plan's included voice"
                aria-label="Reset to your plan's included voice"
                onClick={async () => {
                  const r = await data.resetVoiceProvider("stt");
                  onToast(r.message, r.ok ? "ok" : "warn");
                }}
              >
                <RotateCcw size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {sttCfg?.provider !== "sarvam" && (
          <div className="v2-set__field">
            <label className="v2-set__field-label">Spoken language</label>
            <select
              className="v2-set__select"
              value={sttCfg?.language ?? ""}
              onChange={async (e) => {
                const r = await data.setSTTLanguage(e.target.value);
                onToast(r.message, r.ok ? "ok" : "warn");
              }}
            >
              <option value="">Auto-detect</option>
              <option value="en">English</option>
              <option value="it">Italiano</option>
              <option value="es">Español</option>
              <option value="fr">Français</option>
              <option value="de">Deutsch</option>
              <option value="pt">Português</option>
              <option value="nl">Nederlands</option>
              <option value="pl">Polski</option>
              <option value="tr">Türkçe</option>
              <option value="ru">Русский</option>
              <option value="ar">العربية</option>
              <option value="hi">हिन्दी</option>
              <option value="ja">日本語</option>
              <option value="ko">한국어</option>
              <option value="zh">中文</option>
            </select>
            <p className="v2-set__hint">
              Auto-detect works well; pick a language only if transcripts come
              out wrong.
            </p>
          </div>
        )}

        {(sttCfg?.provider === "openai" ||
          sttCfg?.provider === "groq" ||
          sttCfg?.provider === "sarvam") && (
          <div className="v2-set__field">
            <label className="v2-set__field-label">API key for {sttCfg?.provider}</label>
            <div style={{ display: "flex", gap: "var(--s-2)" }}>
              <input
                className="v2-set__input"
                type="password"
                placeholder="leave empty to keep existing"
                value={sttKey}
                onChange={(e) => setSttKey(e.target.value)}
              />
              <button
                type="button"
                className="v2-set__btn v2-set__btn--primary"
                disabled={!sttKey}
                onClick={async () => {
                  if (!sttCfg) return;
                  const r = await data.setSTTProvider(
                    sttCfg.provider as STTProvider,
                    { api_key: sttKey },
                  );
                  if (r.ok) setSttKey("");
                  onToast(r.message, r.ok ? "ok" : "warn");
                }}
              >
                Save key
              </button>
            </div>
            <p className="v2-set__hint">
              {(sttCfg?.provider === "openai" && sttCfg?.has_openai_key) ||
              (sttCfg?.provider === "groq" && sttCfg?.has_groq_key) ||
              (sttCfg?.provider === "sarvam" && sttCfg?.has_sarvam_key)
                ? "API key configured."
                : "No key configured."}
            </p>
          </div>
        )}

        {sttCfg?.provider === "local" && (
          <>
            <div className="v2-set__field">
              <label className="v2-set__field-label">Whisper endpoint</label>
              <input
                className="v2-set__input"
                value={sttEndpoint}
                onChange={(e) => setSttEndpoint(e.target.value)}
              />
            </div>
            <div className="v2-set__field">
              <label className="v2-set__field-label">Server type</label>
              <select
                className="v2-set__select"
                value={sttServerType}
                onChange={(e) => setSttServerType(e.target.value)}
              >
                <option value="whisper_cpp">whisper.cpp</option>
                <option value="openai_compatible">OpenAI-compatible</option>
              </select>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="v2-set__btn v2-set__btn--primary"
                onClick={async () => {
                  const r = await data.setSTTProvider("local", {
                    endpoint: sttEndpoint,
                    server_type: sttServerType,
                  });
                  onToast(r.message, r.ok ? "ok" : "warn");
                }}
              >
                Save local STT
              </button>
            </div>
          </>
        )}
      </section>

    </div>
  );
}
