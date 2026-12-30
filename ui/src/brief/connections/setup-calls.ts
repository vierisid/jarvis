/** The server calls behind the setup forms. A refusal is thrown in the server's own words. */
export type SetupCall = <T = Record<string, any>>(path: string, method?: "GET" | "POST" | "PATCH" | "DELETE", body?: unknown) => Promise<T>;

export function createSetupCall(send: (path: string, init: RequestInit) => Promise<Response> = (path, init) => fetch(path, init)): SetupCall {
  return async (path, method = "GET", body) => {
    const response = await send(path, {
      method, credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(45_000),
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const answer = await response.json().catch(() => null);
    const said = [answer?.error, answer?.message].find((text) => typeof text === "string" && text);
    if (!response.ok || answer === null || answer.ok === false) throw new Error(said ?? "Pillow did not answer. Try again.");
    return answer;
  };
}

/** Only a plain https address is ever opened as a sign-in page. */
export function safeLink(value: unknown): string | null {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export interface AuthField {
  name: string; label: string; description?: string; required: boolean;
  kind: "text" | "long_text" | "secret" | "number" | "boolean" | "select" | "json";
  options?: { value: string | number | boolean; label: string }[];
  default?: string | number | boolean;
}
export const isOAuth = (type: string) => ["OAUTH2", "PLATFORM_OAUTH2", "CLOUD_OAUTH2"].includes(type);

/** What to ask for, by kind of sign-in. An app's own field names win where it has them. */
export function fieldsFor(type: string, auth?: { displayName?: string; description?: string; fields?: AuthField[] } | null): AuthField[] {
  if (type === "SECRET_TEXT") return [{ name: "secret_text", label: auth?.displayName || "API key", description: auth?.description, kind: "secret", required: true }];
  if (isOAuth(type)) return [
    { name: "access_token", label: "Access token", kind: "secret", required: true },
    { name: "refresh_token", label: "Refresh token", kind: "secret", required: false },
    { name: "client_id", label: "Client ID", kind: "text", required: false },
    { name: "client_secret", label: "Client secret", kind: "secret", required: false },
    { name: "token_url", label: "Token URL", kind: "text", required: false },
  ];
  if (auth?.fields?.length) return auth.fields;
  return type === "BASIC_AUTH" ? [{ name: "username", label: "Username", kind: "text", required: true }, { name: "password", label: "Password", kind: "secret", required: true }] : [];
}

export type FieldValues = Record<string, string | boolean>;
export const startValues = (fields: AuthField[]): FieldValues => Object.fromEntries(fields.map((field) => {
  if (field.kind === "boolean") return [field.name, field.default === true];
  if (field.kind === "select") return [field.name, String((field.options ?? []).findIndex((option) => option.value === field.default))];
  return [field.name, field.default === undefined ? "" : String(field.default)];
}));

/** The saved value in the shape the app reads, or what is still missing. */
export function credentialValue(type: string, fields: AuthField[], values: FieldValues): { value: Record<string, unknown> } | { problem: string } {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    const typed = values[field.name];
    if (field.kind === "boolean") { out[field.name] = typed === true; continue; }
    const text = field.kind === "secret" || field.kind === "long_text" ? String(typed ?? "") : String(typed ?? "").trim();
    if (field.kind === "select") {
      const option = field.options?.[Number(text)];
      if (option) out[field.name] = option.value; else if (field.required) return { problem: `Choose ${field.label}.` };
      continue;
    }
    if (!text.trim()) { if (field.required) return { problem: `Fill in ${field.label}.` }; continue; }
    if (field.kind === "number") {
      if (!Number.isFinite(Number(text))) return { problem: `${field.label} must be a number.` };
      out[field.name] = Number(text);
    } else if (field.kind === "json") {
      try { out[field.name] = JSON.parse(text); } catch { return { problem: `${field.label} must be valid JSON.` }; }
    } else out[field.name] = text;
  }
  return { value: type === "CUSTOM_AUTH" ? { type, props: out } : isOAuth(type) ? out : { type, ...out } };
}

/** A name the owner never sees; it only has to be unique for this app. */
export const accountId = (name: string, random: string) =>
  `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "account"}-${random.slice(0, 8)}`;
