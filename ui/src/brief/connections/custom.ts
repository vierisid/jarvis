/** Custom connectors as the dashboard sees them. A saved key is never sent back, only its name. */
export interface CustomConnectorTool { name: string; description: string; readOnly: boolean }
export type CustomConnector = { id: string; name: string; tools: CustomConnectorTool[] } & (
  | { transport: "http"; url: string; headers: string[]; /** Which service of the directory this is. */ service?: string;
      /** Only where the person signed in at the service: whether that still holds. */ signedIn?: boolean }
  | { transport: "stdio"; command: string; args: string[]; env: string[] }
);
/** What to sign in to: a service of the directory, an address, or a connector whose sign-in ended. */
export type SignInTarget = { service: string } | { name: string; url: string } | { id: string };
/** A row without a value keeps the saved one. */
export interface CustomPair { key: string; value?: string }
export type CustomConnectorInput = { name: string } & (
  | { transport: "http"; url: string; headers: CustomPair[] }
  | { transport: "stdio"; command: string; args: string[]; env: CustomPair[] }
);
export interface CustomConnectorsState { localPrograms: boolean; connectors: CustomConnector[] }
export type CustomRefusal = { ok: false; message: string; kind?: string };
export interface CustomConnectorsPort {
  read(): Promise<CustomConnectorsState>;
  test(input: CustomConnectorInput, id: string | null): Promise<{ ok: true; tools: number } | CustomRefusal>;
  save(input: CustomConnectorInput, id: string | null): Promise<{ ok: true; connector: CustomConnector } | CustomRefusal>;
  /** The service's own sign-in page, or the connector itself where the service asks for none. */
  signIn(target: SignInTarget): Promise<{ ok: true; authorize: string } | { ok: true; connector: CustomConnector } | CustomRefusal>;
  remove(id: string): Promise<boolean>;
}

/** The first start of a program can download it, so this waits longer than other requests. */
const WAIT_MS = 120_000;

export function createCustomConnectorsPort(send: (path: string, init: RequestInit) => Promise<Response> = (path, init) => fetch(path, init)): CustomConnectorsPort {
  const ask = async (path: string, method = "GET", body?: unknown) => {
    const response = await send(`/api/connectors${path}`, {
      method, credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(WAIT_MS),
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    return { ok: response.ok, body: (await response.json().catch(() => ({}))) as Record<string, any> };
  };
  const refusal = (body: Record<string, any>): CustomRefusal =>
    ({ ok: false, message: typeof body.error === "string" ? body.error : "Something went wrong. Try again.", kind: body.kind });
  return {
    async read() {
      const { ok, body } = await ask("");
      if (!ok || !Array.isArray(body.connectors)) throw new Error("Custom connectors unavailable");
      return { localPrograms: body.localPrograms === true, connectors: body.connectors };
    },
    async test(input, id) {
      const { ok, body } = await ask("/test", "POST", id ? { ...input, id } : input);
      return ok ? { ok, tools: Number(body.tools) } : refusal(body);
    },
    async save(input, id) {
      const { ok, body } = await ask(id ? `/${encodeURIComponent(id)}` : "", id ? "PUT" : "POST", input);
      return ok ? { ok, connector: body.connector } : refusal(body);
    },
    async signIn(target) {
      const { ok, body } = await ask("/sign-in", "POST", target);
      return !ok ? refusal(body) : typeof body.authorize === "string" ? { ok, authorize: body.authorize } : { ok, connector: body.connector };
    },
    async remove(id) { return (await ask(`/${encodeURIComponent(id)}`, "DELETE")).ok; },
  };
}
