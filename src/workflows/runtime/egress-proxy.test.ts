import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { connect as netConnect, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { decideDestination, EGRESS_REFUSED_HEADER, parseTarget, rewriteHead, rewriteResponseHead, startEgressProxy, type EgressProxy } from "./egress-proxy";

/** 93.184.215.14 stands in for a public server; the proxy really connects to a local fixture. */
const PUBLIC = "93.184.215.14";
const NAMES: Record<string, string[]> = {
  "public.example": [PUBLIC],
  "metadata.example": ["169.254.169.254"],
  "mixed.example": [PUBLIC, "10.0.0.5"],
  "lan.example": ["192.168.1.20"],
  localhost: ["127.0.0.1", "::1"],
};
const resolve = async (host: string) => {
  const found = NAMES[host];
  if (!found) throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
  return found.map((address) => ({ address, family: 4 }));
};
const own = () => new Set<string>(["192.0.2.99"]);

let fixture: ReturnType<typeof Bun.serve>;
let proxy: EgressProxy;
let sandboxApi: ReturnType<typeof Bun.serve>;
const connected: string[] = [];
/** The sandbox API answers as a keep-alive server would, to show the proxy overrides it. */
let keepAliveApi = false;

beforeAll(async () => {
  fixture = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => new Response(`fixture saw ${new URL(req.url).pathname} host=${req.headers.get("host")}`) });
  sandboxApi = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("sandbox api", keepAliveApi ? { headers: { Connection: "keep-alive", "Keep-Alive": "timeout=5" } } : {}) });
  proxy = await startEgressProxy({
    policy: "public-only",
    allowLocal: [{ host: "127.0.0.1", port: sandboxApi.port! }],
    own,
    resolve,
    log: () => {},
    // Every checked destination lands on the fixture; what matters is what was checked.
    connect: (address, port) => {
      connected.push(`${address}:${port}`);
      return netConnect({ host: "127.0.0.1", port: address === "127.0.0.1" ? port : fixture.port! });
    },
  });
});

afterAll(async () => {
  await proxy.close();
  fixture.stop(true);
  sandboxApi.stop(true);
});

/** Send raw bytes to the proxy and read until it closes or `until` matches. */
function raw(text: string, until?: RegExp): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock: Socket = netConnect({ host: "127.0.0.1", port: proxy.port }, () => sock.write(text));
    let out = "";
    sock.on("data", (d) => {
      out += d.toString("latin1");
      if (until?.test(out)) { sock.destroy(); resolve(out); }
    });
    sock.on("close", () => resolve(out));
    sock.on("error", reject);
    setTimeout(() => { sock.destroy(); resolve(out); }, 5_000);
  });
}

describe("egress proxy", () => {
  test("refuses the metadata address, by literal and by name, for CONNECT and plain http", async () => {
    connected.length = 0;
    for (const request of [
      "CONNECT 169.254.169.254:443 HTTP/1.1\r\nHost: 169.254.169.254:443\r\n\r\n",
      "GET http://169.254.169.254/latest/meta-data/ HTTP/1.1\r\nHost: 169.254.169.254\r\n\r\n",
      "CONNECT metadata.example:443 HTTP/1.1\r\n\r\n",
      "GET http://[fd00:ec2::254]/latest/ HTTP/1.1\r\n\r\n",
      "GET http://100.100.100.200/latest/ HTTP/1.1\r\n\r\n",
    ]) {
      const reply = await raw(request);
      expect(reply).toStartWith("HTTP/1.1 403 Forbidden");
      expect(reply).toContain(`${EGRESS_REFUSED_HEADER}: refused`);
    }
    expect(connected).toEqual([]);
  });

  test("refuses loopback, the machine's own addresses, a private address on hosted, and a name with any bad address", async () => {
    connected.length = 0;
    for (const target of ["127.0.0.1:3142", "localhost:3142", "192.0.2.99:80", "lan.example:443", "mixed.example:443", "[::1]:80"]) {
      expect(await raw(`CONNECT ${target} HTTP/1.1\r\n\r\n`)).toStartWith("HTTP/1.1 403");
    }
    expect(connected).toEqual([]);
  });

  test("allows a public destination, connecting to the address it checked", async () => {
    connected.length = 0;
    const plain = await raw("GET http://public.example/hello?x=1 HTTP/1.1\r\nHost: public.example\r\nProxy-Connection: keep-alive\r\n\r\n", /fixture saw/);
    expect(plain).toStartWith("HTTP/1.1 200");
    expect(plain).toContain("fixture saw /hello host=public.example");
    const tunnel = await raw("CONNECT public.example:443 HTTP/1.1\r\n\r\nGET /tunnelled HTTP/1.1\r\nHost: public.example\r\nConnection: close\r\n\r\n", /fixture saw/);
    expect(tunnel).toStartWith("HTTP/1.1 200 Connection Established");
    expect(tunnel).toContain("fixture saw /tunnelled");
    expect(connected).toEqual([`${PUBLIC}:80`, `${PUBLIC}:443`]);
  });

  test("Bun's fetch goes through it, and a refusal reads as the proxy's", async () => {
    const ok = await fetch("http://public.example/via-fetch", { proxy: proxy.url });
    expect(await ok.text()).toContain("fixture saw /via-fetch");
    const refused = await fetch("http://169.254.169.254/latest/meta-data/", { proxy: proxy.url });
    expect(refused.status).toBe(403);
    expect(refused.headers.get(EGRESS_REFUSED_HEADER)).toBe("refused");
  });

  test("the sandbox API is the one local destination, on its own port", async () => {
    const reply = await raw(`GET http://127.0.0.1:${sandboxApi.port}/v1/x HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n`, /sandbox api/);
    expect(reply).toContain("sandbox api");
    expect(await raw(`GET http://127.0.0.1:${sandboxApi.port! + 1}/ HTTP/1.1\r\n\r\n`)).toStartWith("HTTP/1.1 403");
  });

  test("a plain http answer says Connection: close, so a client never reuses a connection the proxy closes", async () => {
    // The proxy forwards one request per client connection and closes it after
    // the answer. Bun.serve does not echo the close it was sent, so without
    // this header Bun's fetch pooled the connection and its next request
    // through the proxy hit the close: ECONNRESET (sales-engine.test.ts).
    keepAliveApi = true;
    try {
      for (const target of [`http://127.0.0.1:${sandboxApi.port}/v1/x`, "http://public.example/a"]) {
        const reply = await raw(`POST ${target} HTTP/1.1\r\nHost: h\r\nConnection: keep-alive\r\nContent-Length: 2\r\n\r\n{}`);
        const [head = "", body] = reply.split("\r\n\r\n");
        expect(head).toStartWith("HTTP/1.1 200");
        expect(head.split("\r\n").filter((l) => /^(connection|keep-alive):/i.test(l))).toEqual(["Connection: close"]);
        expect(body).toMatch(/sandbox api|fixture saw \/a/);
      }
    } finally {
      keepAliveApi = false;
    }
  });

  test("an interim 100 Continue passes as it is and the final answer still says Connection: close", async () => {
    const reply = await new Promise<string>((resolve, reject) => {
      const sock: Socket = netConnect({ host: "127.0.0.1", port: proxy.port }, () =>
        sock.write(`POST http://127.0.0.1:${sandboxApi.port}/v1/x HTTP/1.1\r\nHost: h\r\nExpect: 100-continue\r\nContent-Length: 2\r\n\r\n`));
      let out = "", sent = false;
      sock.on("data", (d) => {
        out += d.toString("latin1");
        if (!sent && out.startsWith("HTTP/1.1 100 Continue\r\n\r\n")) { sent = true; sock.write("{}"); }
      });
      sock.on("close", () => resolve(out));
      sock.on("error", reject);
      setTimeout(() => { sock.destroy(); resolve(out); }, 5_000);
    });
    const [interim, final = "", body] = reply.split("\r\n\r\n");
    expect(interim).toBe("HTTP/1.1 100 Continue");
    expect(final).toStartWith("HTTP/1.1 200");
    expect(final.split("\r\n")).toContain("Connection: close");
    expect(body).toBe("sandbox api");
  });

  test("malformed requests and other schemes are refused without connecting", async () => {
    connected.length = 0;
    expect(await raw("GET https://public.example/ HTTP/1.1\r\n\r\n")).toStartWith("HTTP/1.1 501");
    expect(await raw("GET /relative HTTP/1.1\r\n\r\n")).toStartWith("HTTP/1.1 501");
    expect(await raw("CONNECT public.example HTTP/1.1\r\n\r\n")).toStartWith("HTTP/1.1 400");
    expect(await raw("NONSENSE\r\n\r\n")).toStartWith("HTTP/1.1 400");
    expect(await raw("GET http://nowhere.example/ HTTP/1.1\r\n\r\n")).toStartWith("HTTP/1.1 502");
    expect(connected).toEqual([]);
  });
});

/**
 * A destination that answers each path with scripted bytes: each string is one
 * TCP write, and the connection ends after the last unless `open` is set.
 */
const SCRIPTS: Record<string, { writes: string[]; open?: boolean; reset?: boolean }> = {
  lf: { writes: ["HTTP/1.1 200 OK\nContent-Length: 5\nConnection: keep-alive\n\nhello"] },
  "lf-crlf-body": { writes: ["HTTP/1.1 200 OK\nContent-Length: 8\n\nab\r\n\r\ncd"] },
  garbage: { writes: ["SOMETHING ELSE\r\nConnection: keep-alive\r\n\r\nraw"] },
  split: { writes: ["HTTP/1.1 200 OK\r\nConnection: keep-al", "ive\r\nContent-Length: 2\r\n\r", "\nok"] },
  "lf-interim": { writes: ["HTTP/1.1 100 Continue\n\nHTTP/1.1 200 OK\nContent-Length: 2\n\nok"] },
  interims: { writes: ["HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 103 Early Hints\r\nLink: </a>\r\n\r\nHTTP/1.1 200 OK\r\nConnection: keep-alive\r\nContent-Length: 2\r\n\r\nok"] },
  switching: { writes: ["HTTP/1.1 101 Switching Protocols\r\nConnection: upgrade\r\nUpgrade: x\r\n\r\nraw bytes"] },
  huge: { writes: [`HTTP/1.1 200 OK\r\nX-Big: ${"a".repeat(70 * 1024)}`], open: true },
  "mid-head": { writes: ["HTTP/1.1 200 OK\r\nContent-Len"] },
  "reset-mid-head": { writes: ["HTTP/1.1 200 OK\r\nContent-Len"], reset: true },
};

describe("egress proxy response heads", () => {
  let upstream: Server;
  let scripted: EgressProxy;
  const via = (path: string): Promise<string> =>
    new Promise((resolve, reject) => {
      const sock: Socket = netConnect({ host: "127.0.0.1", port: scripted.port }, () => sock.write(`GET http://public.example/${path} HTTP/1.1\r\nHost: public.example\r\n\r\n`));
      let out = "";
      sock.on("data", (d) => { out += d.toString("latin1"); });
      sock.on("close", () => resolve(out));
      sock.on("error", reject);
      setTimeout(() => { sock.destroy(); resolve(`${out}<timed out>`); }, 5_000);
    });

  beforeAll(async () => {
    upstream = createServer((c) => {
      c.on("error", () => {});
      c.once("data", async (d) => {
        const first = d.toString("latin1");
        if (first.startsWith("POST /first-chunk ")) { c.end(`HTTP/1.1 200 OK\r\nContent-Length: ${first.length}\r\n\r\n${first}`); return; }
        const script = SCRIPTS[d.toString("latin1").split(" ")[1]!.slice(1)]!;
        for (const w of script.writes) { c.write(w); await Bun.sleep(20); }
        if (script.reset) c.resetAndDestroy();
        else if (!script.open) c.end();
      });
    });
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", () => r()));
    const port = (upstream.address() as AddressInfo).port;
    scripted = await startEgressProxy({ policy: "public-only", own, resolve, log: () => {}, connect: () => netConnect({ host: "127.0.0.1", port }) });
  });
  afterAll(async () => {
    await scripted.close();
    upstream.close();
  });

  test("a bare-LF head is rewritten, and a CRLFCRLF in its body is body, not a head end", async () => {
    expect(await via("lf")).toBe("HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello");
    expect(await via("lf-crlf-body")).toBe("HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\nab\r\n\r\ncd");
  });

  test("bytes that do not start with a status line pass raw", async () => {
    expect(await via("garbage")).toBe(SCRIPTS.garbage!.writes[0]!);
  });

  test("a head split across writes, even inside its CRLFCRLF, is rewritten whole", async () => {
    expect(await via("split")).toBe("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
  });

  test("several interim heads pass as they are and only the final one is rewritten", async () => {
    expect(await via("interims")).toBe("HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 103 Early Hints\r\nLink: </a>\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
  });

  test("a bare-LF interim head passes as it is, and the final head after it is rewritten", async () => {
    expect(await via("lf-interim")).toBe("HTTP/1.1 100 Continue\n\nHTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
  });

  test("the request head and the body bytes that came with it reach the destination in one write", async () => {
    // Bun.serve closes about 1 in 25,000 connections unanswered when a
    // Connection: close head and its body arrive in two writes.
    const reply = await new Promise<string>((resolve, reject) => {
      const sock: Socket = netConnect({ host: "127.0.0.1", port: scripted.port }, () =>
        sock.write("POST http://public.example/first-chunk HTTP/1.1\r\nHost: public.example\r\nContent-Length: 7\r\n\r\n{\"a\":1}"));
      let out = "";
      sock.on("data", (d) => { out += d.toString("latin1"); });
      sock.on("close", () => resolve(out));
      sock.on("error", reject);
    });
    expect(reply.slice(reply.indexOf("\r\n\r\n") + 4)).toBe("POST /first-chunk HTTP/1.1\r\nHost: public.example\r\nContent-Length: 7\r\nConnection: close\r\n\r\n{\"a\":1}");
  });

  test("a 101 passes as it is", async () => {
    expect(await via("switching")).toBe(SCRIPTS.switching!.writes[0]!);
  });

  test("an oversized head, or an upstream closing mid-head, is a 502 from the proxy, not a bare reset", async () => {
    const huge = await via("huge");
    expect(huge).toStartWith("HTTP/1.1 502");
    expect(huge).toContain("response head from public.example too large");
    expect(huge).not.toContain("X-Big");
    const cut = await via("mid-head");
    expect(cut).toStartWith("HTTP/1.1 502");
    expect(cut).toContain("public.example closed the connection before its response head ended");
    expect(await via("reset-mid-head")).toStartWith("HTTP/1.1 502");
  });

  test("Bun's fetch pools through the proxy to a keep-alive server without a single reset", async () => {
    // The symptom itself (sales-engine.test.ts): before the response said
    // Connection: close, about 1 in 1000 sequential fetches reused a closed
    // connection and failed with ECONNRESET. Probabilistic: the header tests
    // above pin the cause; this pins what a step sees.
    const failures: string[] = [];
    for (let i = 0; i < 400; i++) {
      try {
        const reply = await fetch(`http://127.0.0.1:${sandboxApi.port}/v1/x`, { method: "POST", body: "{}", proxy: proxy.url });
        const text = await reply.text();
        if (text !== "sandbox api") failures.push(`answer ${i}: ${reply.status} ${JSON.stringify(text.slice(0, 200))}`);
      } catch (e) {
        failures.push(`${i}: ${String(e)}`);
      }
      if (i % 3 === 0) await Bun.sleep(1);
    }
    expect(failures).toEqual([]);
  }, 20_000);
});

describe("egress proxy pieces", () => {
  test("private-allowed reaches the LAN, never link-local or loopback", async () => {
    const opts = { policy: "private-allowed" as const, resolve, own };
    expect(await decideDestination("lan.example", 443, opts)).toBe("192.168.1.20");
    await expect(decideDestination("metadata.example", 80, opts)).rejects.toThrow("not a destination");
    await expect(decideDestination("127.0.0.1", 80, opts)).rejects.toThrow("not a destination");
  });

  test("targets and heads", () => {
    expect(parseTarget("CONNECT", "[2001:db8::1]:443")).toEqual({ host: "2001:db8::1", port: 443, path: "" });
    expect(parseTarget("CONNECT", "host:99999")).toBeNull();
    expect(parseTarget("GET", "http://user:pw@host/")).toBeNull();
    expect(parseTarget("GET", "http://host:8080/a?b")).toEqual({ host: "host", port: 8080, path: "/a?b" });
    expect(rewriteHead("GET", "/a", "HTTP/1.1", ["Host: h", "Proxy-Authorization: x", "Connection: keep-alive", "Accept: */*"]))
      .toBe("GET /a HTTP/1.1\r\nHost: h\r\nAccept: */*\r\nConnection: close\r\n\r\n");
    expect(rewriteResponseHead("HTTP/1.1 200 OK\r\nconnection: keep-alive\r\nKeep-Alive: timeout=5\r\nContent-Length: 2"))
      .toBe("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n");
    // A folded continuation goes with the header it continues; a line with no colon names no header.
    expect(rewriteResponseHead("HTTP/1.1 200 OK\r\nConnection: keep-alive,\r\n Upgrade\r\nkeep-alivex\r\nX-A: 1\r\n\tmore"))
      .toBe("HTTP/1.1 200 OK\r\nkeep-alivex\r\nX-A: 1\r\n\tmore\r\nConnection: close\r\n\r\n");
    expect(rewriteHead("GET", "/", "HTTP/1.1", ["Host: h", "Keep-Alive: 5", " folded", "keep-alivex"]))
      .toBe("GET / HTTP/1.1\r\nHost: h\r\nkeep-alivex\r\nConnection: close\r\n\r\n");
  });
});
