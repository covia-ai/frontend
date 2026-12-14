import { test as base, expect, type Page, type Request, type Route } from "@playwright/test";
import { createHash } from "node:crypto";
import { Ed25519Auth } from "@covia/covia-sdk";
import { seedConsent } from "./browser";

/**
 * A fake Covia venue served through Playwright request interception, so E2E
 * tests run without a Java venue and every test starts from known state.
 *
 * - The mock answers at MOCK_VENUE_URL, the local venue that non-production
 *   builds list by default (`src/hooks/use-venues.ts`).
 * - Every other origin except the app itself is refused as unreachable: the
 *   hosted default venues, analytics, fonts. Tests never touch the network.
 * - A venue request with no handler gets a 404 and is recorded in `unhandled`;
 *   the fixture fails the test if any are left, so a gap in the mock shows up
 *   instead of quietly changing what the page renders.
 *
 * Response shapes follow the venue's own code (covia `CoviaAPI`, `ApiErrors`)
 * and the SDK types. When the venue's API changes, change them here once.
 */

export const MOCK_VENUE_URL = "http://127.0.0.1:8080";
export const MOCK_VENUE_DID = "did:key:z6MkTestVenue0000000000000000000000000000000000";

// A fixed, test-only Ed25519 key: same DID every run, so assertions can name it.
export const TEST_DEVICE_KEY_HEX = "11".repeat(32);
export const TEST_USER_DID = Ed25519Auth.fromHex(TEST_DEVICE_KEY_HEX).getDID();

type Json = unknown;

const REPLY = Symbol("reply");
type Reply = {
  [REPLY]: true;
  status: number;
  body: string;
  contentType: string;
};

/** A handler's result: a JSON body (sent with 200), or a reply built with `problem`/`sse`. */
export type HandlerResult = Json | Reply;
export type Handler = (req: Request, url: URL) => HandlerResult | Promise<HandlerResult>;

/**
 * An error response as the venue sends it (covia `ApiErrors`): RFC 9457
 * problem details, whose `error` member repeats `detail`. The SDK takes the
 * message from `error`, so a body without it would test a venue that doesn't exist.
 */
export function problem(status: number, detail: string): Reply {
  const title = STATUS_TITLES[status] ?? "Error";
  return {
    [REPLY]: true,
    status,
    contentType: "application/problem+json",
    body: JSON.stringify({ title, status, detail, error: detail }),
  };
}

/** A complete Server-Sent Events stream: each value becomes one `data:` event. */
export function sse(...events: Json[]): Reply {
  return {
    [REPLY]: true,
    status: 200,
    contentType: "text/event-stream",
    body: events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""),
  };
}

/** A plain body with its own content type, e.g. a file's bytes as text. */
export function content(body: string, contentType = "text/plain"): Reply {
  return { [REPLY]: true, status: 200, contentType, body };
}

/**
 * A DLFS drive's tree: a folder is an object of entries, a file is its text
 * content. `{ "readme.md": "# Hi", reports: { "q3.txt": "…" } }`.
 */
export type DriveTree = { [name: string]: string | DriveTree };

const STATUS_TITLES: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

function isReply(value: unknown): value is Reply {
  return typeof value === "object" && value !== null && REPLY in value;
}

/** `GET /api/v1/status`, as covia's CoviaAPI.getStatus returns it (checked against 0.10.1). */
export function statusBody(overrides: Record<string, Json> = {}) {
  return {
    status: "OK",
    did: MOCK_VENUE_DID,
    name: "Mock Venue",
    version: "0.10.0",
    url: MOCK_VENUE_URL,
    ts: 0, // epoch milliseconds, as the venue sends it
    ucanProfile: "0.10.0",
    stats: { assets: 0, users: 1, ops: 0, jobs: 0, userJobs: 0 },
    access: { public: true, userAutoCreate: true, publicCaps: "read-only" },
    ...overrides,
  };
}

/**
 * An operation's catalog entry: full inline asset metadata, as a venue stores
 * it under v/ops (shape from covia's `adapters/*.json` resources).
 */
export function operationMeta(
  name: string,
  adapter: string,
  input: Record<string, Json> = { type: "object", properties: {} },
  extra: Record<string, Json> = {},
) {
  return {
    name,
    description: `${name} (mock)`,
    operation: { adapter, input, output: { type: "object", properties: {} } },
    ...extra,
  };
}

/**
 * A HITL request record as the venue stores it in the user's `h/` inbox
 * (shape from a 0.13 venue). Mount with `setValues({ [`h/${r.id}`]: r })`, and
 * add `operationMeta` at `v/ops/hitl/respond` so the page can answer it.
 */
export function hitlRequest(
  id: string,
  title: string,
  asks: Json[],
  extra: Record<string, Json> = {},
): Record<string, Json> {
  return { id, title, asks, status: "open", created: Date.now() - 60_000, ...extra };
}

/**
 * A job record, as `GET /api/v1/jobs/{id}` returns it (SDK `JobMetadata`;
 * shape checked against a 0.10.1 venue). `id` is "0x" + 32 hex digits; the
 * job list carries the same id without the prefix.
 */
export type JobRecord = {
  id: string;
  status: "PENDING" | "STARTED" | "COMPLETE" | "FAILED" | "CANCELLED" | string;
  op: string;
  input: Json;
  output?: Json;
  error?: string;
  /** The operation's display name, e.g. "Echo Operation". */
  name?: string;
  adapter?: string;
  /** Epoch milliseconds. */
  created: number;
  updated: number;
};

/** A pending scheduled event, as `GET /api/v1/schedules` lists it (0.13). */
export type ScheduledEventRecord = {
  handle: string;
  op: string;
  /** Fire time, epoch milliseconds. */
  time: number;
  input?: Json;
  description?: string;
  repeat?: { every: number };
};

/**
 * An agent as the venue's job-free agent reads return it (`GET /api/v1/agents`
 * and `/api/v1/agents/{id}`; shapes checked against a 0.13 venue). Only
 * `agentId` and `status` are required; the rest default as a fresh agent's do.
 */
export type MockAgent = {
  agentId: string;
  status: "SLEEPING" | "RUNNING" | "SUSPENDED" | "TERMINATED" | string;
  config?: Record<string, Json>;
  tasks?: number;
  /** Jobs paused on a person, by kind (covia#557). */
  awaiting?: { auth: number; input: number };
  /** Present while SUSPENDED: when, by whom, and the optional reason. */
  suspension?: { ts: number; by: string; reason?: string };
  timelineLength?: number;
};

/**
 * An asset: its metadata (`name` required) and, for a content artifact, the
 * content its `content` descriptor points at. The id is a content hash the
 * mock derives from the name.
 */
export type MockAsset = {
  name: string;
  metadata?: Record<string, Json>;
  /** The content, served at `/api/v1/content/<DID>/a/<hash>`. */
  content?: string;
  contentType?: string;
};

export type StoredAsset = { owner: string; metadata: Record<string, Json>; content?: string };

export type RecordedRequest = { method: string; path: string; search: string; body: Json };

export type MockVenue = {
  readonly url: string;
  /**
   * Mock one route. `path` matches the URL pathname: a string exactly, a
   * RegExp by test. The latest registration wins, so tests can override defaults.
   */
  on(method: string, path: string | RegExp, handler: Handler): void;
  /** Every request the app sent to the venue, in order. */
  readonly requests: RecordedRequest[];
  /** Venue requests no handler answered. Must be empty when the test ends. */
  readonly unhandled: RecordedRequest[];
  /** Requests that persist a job on a real venue: REST invoke or MCP tools/call. */
  invocations(): RecordedRequest[];
  /** Let requests to these paths go unhandled without failing the test. */
  allowUnhandled(path: string | RegExp): void;
  /**
   * Set the lattice served by `GET /api/v1/values/read` and `/values/slice`. Keys are
   * mount paths: `{ "v/ops": {...} }` makes `v/ops` and everything beneath it
   * readable. An absent path reads as `{exists:false}`, as on a real venue.
   */
  setValues(values: Record<string, Json>): void;
  /** Answer one MCP JSON-RPC method on `POST /mcp`. `tools/list` defaults to no tools. */
  onMcp(method: string, result: (params: Json) => Json): void;
  /**
   * How an invocation finishes. Defaults to COMPLETE with `{}` output; return
   * `{ status: "FAILED", error: "…" }` for a failed job. The job is stored and
   * served from `GET /api/v1/jobs/{id}` and its SSE stream.
   */
  onInvoke(finish: (op: string, input: Json) => Partial<JobRecord>): void;
  /** Jobs created so far, by id. */
  readonly jobs: Map<string, JobRecord>;
  /**
   * Seed the user's job history: served by the job index (`values/list` and
   * `values/slice` on `j`, oldest first, as the venue keys it) and the job
   * routes. Replaces any jobs so far.
   */
  setJobs(records: JobRecord[]): void;
  /** The user's pending scheduled events (`GET /api/v1/schedules`). */
  setSchedules(events: ScheduledEventRecord[]): void;
  /**
   * The user's DLFS drives, by name: served by the job-free DLFS reads
   * (`/api/v1/dlfs/drives`, `/dlfs/list`) and file content
   * (`/api/v1/content/dlfs/<drive>/<path>`).
   */
  setDrives(drives: Record<string, DriveTree>): void;
  /**
   * The user's secrets, by name and value. The venue lists names only
   * (`GET /api/v1/secrets`); `secret:set` adds one, `DELETE` removes one.
   */
  setSecrets(secrets: Record<string, string>): void;
  /** The secrets as stored now, values included, to check what was set. */
  readonly secrets: Map<string, string>;
  /**
   * Assets, by where they live: `catalog` is the venue's (`<venue DID>/a/<hash>`,
   * listed by `GET /api/v1/assets?expand=metadata`), `own` the signed-in
   * user's (`<user DID>/a/<hash>`, listed by `?scope=own`, with metadata on
   * `expand=metadata`). Each is readable
   * by its DID URL and its content served. `POST /api/v1/assets` and
   * `PUT …/content` add to `own`, as the venue does.
   */
  setAssets(assets: { catalog?: MockAsset[]; own?: MockAsset[] }): void;
  /** The asset id a MockAsset gets: a hash of its name. */
  assetHash(name: string): string;
  /** Assets stored now, by hash: owner DID, metadata and content. */
  readonly assets: Map<string, StoredAsset>;
  /**
   * Start the page signed in to the mock venue with the fixed test device key,
   * by seeding the persisted `venue-auth` store. Call before `page.goto`.
   */
  signIn(): Promise<{ did: string }>;
  /**
   * The signed-in user's agents, served by the job-free agent reads. Each has
   * no sessions. An id not listed reads as 404, as on a real venue.
   */
  setAgents(agents: MockAgent[]): void;
};

async function installMockVenue(page: Page, appOrigin: string): Promise<MockVenue> {
  const handlers: { method: string; path: string | RegExp; handler: Handler }[] = [];
  const allowed: (string | RegExp)[] = [];
  const requests: RecordedRequest[] = [];
  const unhandled: RecordedRequest[] = [];
  const jobs = new Map<string, JobRecord>();
  const venueOrigin = new URL(MOCK_VENUE_URL).origin;
  let lattice: Record<string, Json> = {};
  let agents: MockAgent[] = [];
  let schedules: ScheduledEventRecord[] = [];
  let drives: Record<string, DriveTree> = {};
  const secrets = new Map<string, string>();
  const assets = new Map<string, StoredAsset>();
  const fileTimes = new Map<string, number>();
  const setAt = (path: string, value: Json) => {
    const keys = path.split("/").filter(Boolean);
    let node = lattice;
    for (const key of keys.slice(0, -1)) {
      const next = node[key];
      node = (next && typeof next === "object" && !Array.isArray(next) ? next : (node[key] = {})) as Record<string, Json>;
    }
    node[keys[keys.length - 1]] = value;
  };
  const deleteAt = (path: string) => {
    const keys = path.split("/").filter(Boolean);
    let node: Json = lattice;
    for (const key of keys.slice(0, -1)) {
      if (!node || typeof node !== "object") return;
      node = (node as Record<string, Json>)[key];
    }
    if (node && typeof node === "object") delete (node as Record<string, Json>)[keys[keys.length - 1]];
  };
  const mcp = new Map<string, (params: Json) => Json>([["tools/list", () => ({ tools: [] })]]);
  let finish: (op: string, input: Json) => Partial<JobRecord> = () => ({ status: "COMPLETE", output: {} });

  const matchesPath = (pattern: string | RegExp, path: string) =>
    typeof pattern === "string" ? pattern === path : pattern.test(path);

  const venue: MockVenue = {
    url: MOCK_VENUE_URL,
    on(method, path, handler) {
      handlers.unshift({ method: method.toUpperCase(), path, handler });
    },
    requests,
    unhandled,
    invocations: () =>
      requests.filter(
        (r) =>
          r.method === "POST" &&
          (r.path === "/api/v1/invoke" ||
            (r.path === "/mcp" && (r.body as { method?: string } | null)?.method === "tools/call")),
      ),
    allowUnhandled(path) {
      allowed.push(path);
    },
    setValues(values) {
      lattice = {};
      for (const [path, value] of Object.entries(values)) setAt(path, value);
    },
    setDrives(next) {
      drives = next;
    },
    setSecrets(next) {
      secrets.clear();
      for (const [name, value] of Object.entries(next)) secrets.set(name, value);
    },
    secrets,
    setAssets({ catalog = [], own = [] }) {
      assets.clear();
      const store = (owner: string) => (a: MockAsset) => {
        const metadata: Record<string, Json> = { name: a.name, ...a.metadata };
        if (a.content !== undefined) {
          metadata.content = { contentType: a.contentType ?? "text/plain", sha256: sha256(a.content), ...(a.metadata?.content as object) };
        }
        assets.set(nameHash(a.name), { owner, metadata, content: a.content });
      };
      catalog.forEach(store(MOCK_VENUE_DID));
      own.forEach(store(TEST_USER_DID));
    },
    assetHash: nameHash,
    assets,
    onMcp(method, result) {
      mcp.set(method, result);
    },
    onInvoke(next) {
      finish = next;
    },
    jobs,
    setJobs(records) {
      jobs.clear();
      for (const job of [...records].sort((a, b) => a.created - b.created)) jobs.set(job.id, job);
    },
    setSchedules(events) {
      schedules = events;
    },
    async signIn() {
      const auth = { type: "keypair", privateKeyHex: TEST_DEVICE_KEY_HEX, did: TEST_USER_DID };
      // useAuthStore's persist envelope (src/hooks/use-auth.ts, version 1),
      // keyed by venue DID as loginWithKeypair records it.
      const stored = JSON.stringify({
        state: {
          authMap: { [MOCK_VENUE_DID]: auth },
          accountsMap: { [MOCK_VENUE_DID]: [auth] },
          deviceKeyHex: TEST_DEVICE_KEY_HEX,
          deviceKeys: [TEST_DEVICE_KEY_HEX],
        },
        version: 1,
      });
      await page.addInitScript((value) => localStorage.setItem("venue-auth", value), stored);
      return { did: TEST_USER_DID };
    },
    setAgents(next) {
      agents = next;
    },
  };

  // ---- Defaults: what every page reads. Tests override with venue.on(...). ----

  venue.on("GET", "/api/v1/status", () => statusBody());
  // Assets (shapes checked against a 0.13 venue). The catalogue listing is
  // DID URLs with metadata inlined; `scope=own` is summaries with the owner's
  // DID URL as `ref`. Metadata comes back as text/plain JSON, as the venue sends it.
  const listPage = <T,>(items: T[], url: URL) => {
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 100);
    return { items: items.slice(offset, offset + limit), total: items.length, offset, limit };
  };
  venue.on("GET", "/api/v1/assets", (_req, url) => {
    const entries = [...assets.entries()];
    if (url.searchParams.get("scope") === "own") {
      const own = entries.filter(([, a]) => a.owner === TEST_USER_DID);
      return listPage(
        own.map(([hash, a]) => ({
          id: hash,
          ref: `${TEST_USER_DID}/a/${hash}`,
          name: a.metadata.name ?? null,
          type: a.metadata.type ?? null,
          description: a.metadata.description ?? null,
          ...(url.searchParams.get("expand") === "metadata" ? { metadata: a.metadata } : {}),
        })),
        url,
      );
    }
    const catalog = entries.filter(([, a]) => a.owner === MOCK_VENUE_DID);
    return listPage(catalog.map(([hash, a]) => ({ id: `${MOCK_VENUE_DID}/a/${hash}`, metadata: a.metadata })), url);
  });
  // A DID URL resolves under that DID only; a bare hash, the venue's or the caller's.
  const assetAt = (id: string) => {
    const [, did, hash] = /^(?:(did:[^/]+)\/a\/)?([0-9a-f]{64})$/.exec(id) ?? [];
    const asset = hash ? assets.get(hash) : undefined;
    return asset && (!did || asset.owner === did) ? asset : undefined;
  };
  venue.on("GET", /^\/api\/v1\/assets\/[^?]+$/, (_req, url) => {
    const id = decodeURIComponent(url.pathname.slice("/api/v1/assets/".length));
    const asset = assetAt(id);
    return asset ? content(JSON.stringify(asset.metadata)) : problem(404, `Asset not found: ${id}`);
  });
  venue.on("GET", /^\/api\/v1\/content\/did:/, (_req, url) => {
    const id = decodeURIComponent(url.pathname.slice("/api/v1/content/".length));
    const asset = assetAt(id);
    if (asset?.content === undefined) return problem(404, `Asset not found: ${id}`);
    const type = (asset.metadata.content as { contentType?: string }).contentType;
    return content(asset.content, type);
  });
  venue.on("POST", "/api/v1/assets", (req) => {
    const metadata = req.postDataJSON() as Record<string, Json>;
    const hash = sha256(JSON.stringify(metadata));
    assets.set(hash, { owner: TEST_USER_DID, metadata });
    return { [REPLY]: true, status: 201, contentType: "application/json", body: JSON.stringify(hash) } as Reply;
  });
  venue.on("PUT", /^\/api\/v1\/assets\/[0-9a-f]{64}\/content$/, (req, url) => {
    const hash = url.pathname.split("/")[4];
    const asset = assets.get(hash);
    if (!asset) return problem(404, `Asset not found: ${hash}`);
    asset.content = req.postData() ?? "";
    return `0x${sha256(asset.content)}`;
  });
  // The caller's job ids, bare hex (no 0x), in the venue's page envelope.
  venue.on("GET", "/api/v1/jobs", () => {
    const items = [...jobs.keys()].map((id) => id.replace(/^0x/, ""));
    return { items, total: items.length, offset: 0, limit: items.length };
  });
  // Names only, never values, as the venue lists them.
  venue.on("GET", "/api/v1/secrets", () => ({ total: secrets.size, items: [...secrets.keys()] }));
  venue.on("DELETE", /^\/api\/v1\/secrets\/[^/]+$/, (_req, url) => {
    const name = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    if (!secrets.delete(name)) return problem(404, `Secret not found: ${name}`);
    return content("");
  });
  // No OAuth providers configured: a venue then serves no /login page.
  venue.on("GET", "/login", () => problem(404, "Not Found"));
  venue.on("GET", "/.well-known/mcp", () => ({ server_url: `${MOCK_VENUE_URL}/mcp` }));

  // Agents: job-free reads (covia #180, #233). The list leaves out config and
  // timelineLength, which only the single-agent read carries.
  const agentRecord = (a: MockAgent) => ({
    tasks: 0,
    address: `${TEST_USER_DID}/g/${a.agentId}`,
    awaiting: { auth: 0, input: 0 },
    controller: TEST_USER_DID,
    ...a,
  });
  venue.on("GET", "/api/v1/agents", (_req, url) => {
    const all = url.searchParams.get("includeTerminated") === "true";
    return {
      agents: agents
        .filter((a) => all || a.status !== "TERMINATED")
        .map((a) => {
          const { config: _config, timelineLength: _timeline, ...listed } = agentRecord(a);
          return listed;
        }),
    };
  });
  venue.on("GET", /^\/api\/v1\/agents\/[^/]+$/, (_req, url) => {
    const id = decodeURIComponent(url.pathname.split("/")[4]);
    const agent = agents.find((a) => a.agentId === id);
    return agent
      ? { timelineLength: 0, config: {}, ...agentRecord(agent) }
      : problem(404, `Agent not found: ${id}`);
  });
  // An agent's live run-loop events. A real venue keeps the stream open; the
  // mock sends a complete stream with no events, so nothing is in flight.
  venue.on("GET", /^\/api\/v1\/agents\/[^/]+\/sse$/, (_req, url) => {
    const id = decodeURIComponent(url.pathname.split("/")[4]);
    return agents.some((a) => a.agentId === id) ? sse() : problem(404, `Agent not found: ${id}`);
  });

  // The job index's keys, oldest first, as the venue lists an Index.
  // A path's keys, as the venue lists them: the job index on `j`; otherwise
  // the setValues lattice, where a namespace root always exists (empty until
  // written), a missing path is Nil, and a leaf lists only its type and size.
  const NAMESPACES = new Set(["v", "w", "o", "a", "g", "j", "h", "s"]);
  venue.on("GET", "/api/v1/values/list", (_req, url) => {
    const path = url.searchParams.get("path") ?? "";
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const page = (keys: string[], type: string) => {
      const limit = Number(url.searchParams.get("limit") ?? keys.length);
      return { type, keys: keys.slice(offset, offset + limit), count: keys.length, offset, exists: true };
    };
    if (path === "j") return page([...jobs.keys()], "Index");
    const { found, node } = lookup(path);
    if (!found) return NAMESPACES.has(path) ? page([], "Map") : { type: "Nil", exists: false };
    if (node && typeof node === "object" && !Array.isArray(node)) return page(Object.keys(node), "Map");
    if (typeof node === "string") return { type: "String", count: node.length, exists: true };
    return { type: Array.isArray(node) ? "Vector" : typeof node, exists: true };
  });

  // DLFS: drives, a folder's entries, and a file's content.
  const driveNode = (drive: string, path: string): string | DriveTree | undefined => {
    let node: string | DriveTree | undefined = drives[drive];
    for (const segment of path.split("/").filter(Boolean)) {
      if (!node || typeof node === "string") return undefined;
      node = node[segment];
    }
    return node;
  };
  const modified = (key: string) => {
    if (!fileTimes.has(key)) fileTimes.set(key, Date.now() - 3_600_000);
    return fileTimes.get(key)!;
  };
  venue.on("GET", "/api/v1/dlfs/drives", () => ({ drives: Object.keys(drives) }));
  venue.on("GET", "/api/v1/dlfs/list", (_req, url) => {
    const drive = url.searchParams.get("drive") ?? "";
    const path = url.searchParams.get("path") ?? "";
    const folder = driveNode(drive, path);
    if (!folder || typeof folder === "string") return problem(404, `Not found: ${drive}/${path}`);
    return {
      entries: Object.entries(folder).map(([name, child]) =>
        typeof child === "string"
          ? { type: "file", name, size: new TextEncoder().encode(child).length, modified: modified(`${drive}/${path}/${name}`) }
          : { type: "directory", name, size: 0, modified: modified(`${drive}/${path}/${name}`) },
      ),
    };
  });
  venue.on("GET", /^\/api\/v1\/content\/dlfs\//, (_req, url) => {
    const [drive, ...rest] = url.pathname.replace("/api/v1/content/dlfs/", "").split("/").map(decodeURIComponent);
    const file = driveNode(drive, rest.join("/"));
    return typeof file === "string" ? content(file) : problem(404, `Not found: ${drive}/${rest.join("/")}`);
  });

  venue.on("GET", "/api/v1/schedules", () => ({
    events: schedules.map((e) => ({
      created: e.time - 3_600_000,
      caller: TEST_USER_DID,
      track: false,
      id: "0x" + e.handle.slice(-16),
      ...e,
    })),
  }));

  // Values API: job-free lattice reads, over what setValues mounted.
  const lookup = (path: string): { found: boolean; node: Json } => {
    let node: Json = lattice;
    for (const key of path.split("/").filter(Boolean)) {
      if (!node || typeof node !== "object" || !(key in node)) return { found: false, node: undefined };
      node = (node as Record<string, Json>)[key];
    }
    return { found: true, node };
  };
  venue.on("GET", "/api/v1/values/read", (_req, url) => {
    const { found, node } = lookup(url.searchParams.get("path") ?? "");
    return found ? { exists: true, value: node } : { exists: false };
  });
  // A page of a collection: a map's entries as {key, value}, as the venue
  // pages a Map. An agent's sessions (g/<id>/sessions) are an Index, and the
  // mock's agents have none.
  venue.on("GET", "/api/v1/values/slice", (_req, url) => {
    const path = url.searchParams.get("path") ?? "";
    if (/^g\/[^/]+\/sessions$/.test(path)) return { type: "Index", count: 0, values: [] };
    if (path === "j") {
      const records = [...jobs.values()];
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? records.length);
      return {
        type: "Index",
        count: records.length,
        offset,
        exists: true,
        values: records.slice(offset, offset + limit).map((job) => ({ key: job.id, value: job })),
      };
    }
    const { found, node } = lookup(path);
    if (!found || !node || typeof node !== "object" || Array.isArray(node)) return { exists: false };
    const entries = Object.entries(node as Record<string, Json>);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? entries.length);
    return {
      type: "Map",
      count: entries.length,
      values: entries.slice(offset, offset + limit).map(([key, value]) => ({ key, value })),
    };
  });
  // Counts over a lattice collection (e.g. pending approvals under h/).
  // Counts over a lattice collection, grouped by one field of each entry
  // (e.g. the inbox's open requests: path=h&groupBy=status).
  venue.on("GET", "/api/v1/values/aggregate", (_req, url) => {
    const { found, node } = lookup(url.searchParams.get("path") ?? "");
    if (!found || !node || typeof node !== "object") return { exists: false };
    const entries = Object.values(node as Record<string, Json>);
    const field = url.searchParams.get("groupBy");
    const groups: Record<string, { count: number }> = {};
    if (field) {
      for (const entry of entries) {
        const key = String((entry as Record<string, Json> | null)?.[field] ?? "");
        (groups[key] ??= { count: 0 }).count += 1;
      }
    }
    return { count: entries.length, exists: true, groups };
  });

  // MCP JSON-RPC.
  venue.on("POST", "/mcp", (req) => {
    const { id, method, params } = req.postDataJSON() as { id: Json; method: string; params: Json };
    const answer = mcp.get(method);
    return answer
      ? { jsonrpc: "2.0", id, result: answer(params) }
      : { jsonrpc: "2.0", id, error: { code: -32601, message: `mock venue: no MCP method ${method}` } };
  });

  // Jobs: invoke stores a record; the record is readable and streamable.
  venue.on("POST", "/api/v1/invoke", (req) => {
    const { operation, input } = req.postDataJSON() as { operation: string; input: Json };
    // Lattice writes land in the setValues lattice, so the page's re-read
    // sees them, as on a venue.
    const target = input as { path?: string; value?: Json } | null;
    if (operation === "v/ops/covia/write" && target?.path) setAt(target.path, target.value ?? null);
    if (operation === "v/ops/covia/delete" && target?.path) deleteAt(target.path);
    // hitl:respond resolves a request in the user's h/ inbox, as the venue
    // does: answered or rejected, with the response kept on the record.
    if (operation === "v/ops/hitl/respond") {
      const { id, outcome, answers, comment } = input as {
        id: string; outcome: "answer" | "reject"; answers?: Json; comment?: string;
      };
      const { found, node } = lookup(`h/${id}`);
      if (!found) return problem(400, `HITL request not found: ${id}`);
      setAt(`h/${id}`, {
        ...(node as Record<string, Json>),
        status: outcome === "answer" ? "answered" : "rejected",
        response: { outcome, ...(answers ? { answers } : {}), ...(comment ? { comment } : {}) },
      });
    }
    // secret:set stores the value, and the job keeps it only as "HIDDEN", as
    // the venue redacts the operation's secretFields.
    let recorded = input;
    if (operation === "v/ops/secret/set") {
      const { name, value } = input as { name: string; value: string };
      secrets.set(name, value);
      recorded = { name, value: "HIDDEN" };
    }
    const now = Date.now();
    const id = "0x" + (jobs.size + 1).toString(16).padStart(32, "0");
    const job: JobRecord = { id, op: operation, input: recorded, created: now, updated: now, status: "COMPLETE", ...finish(operation, input) };
    jobs.set(id, job);
    return job;
  });
  // Accepts the id with or without its 0x prefix, as the venue does.
  const jobFor = (url: URL) => jobs.get("0x" + (url.pathname.split("/")[4] ?? "").replace(/^0x/, ""));
  venue.on("GET", /^\/api\/v1\/jobs\/(0x)?[0-9a-f]+$/, (_req, url) => jobFor(url) ?? problem(404, "Job not found"));
  // Cancel: the venue accepts, and the job reads as CANCELLED from then on.
  venue.on("PUT", /^\/api\/v1\/jobs\/(0x)?[0-9a-f]+\/cancel$/, (_req, url) => {
    const job = jobFor(url);
    if (!job) return problem(404, "Job not found");
    jobs.set(job.id, { ...job, status: "CANCELLED", updated: Date.now() });
    return { id: job.id, accepted: true };
  });
  venue.on("GET", /^\/api\/v1\/jobs\/(0x)?[0-9a-f]+\/sse$/, (_req, url) => {
    const job = jobFor(url);
    return job ? sse(job) : problem(404, "Job not found");
  });

  // ---- Routing ----

  await page.context().route(
    (url) => url.origin !== appOrigin,
    async (route: Route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== venueOrigin) return route.abort("connectionrefused");

      const method = req.method();
      const headers = corsHeaders(req);
      // Cross-origin preflight: the venue allows any origin.
      if (method === "OPTIONS") return route.fulfill({ status: 204, headers });

      const record: RecordedRequest = { method, path: url.pathname, search: url.search, body: bodyOf(req) };
      requests.push(record);

      const entry = handlers.find((h) => (h.method === "*" || h.method === method) && matchesPath(h.path, url.pathname));
      let result: HandlerResult;
      if (entry) {
        result = await entry.handler(req, url);
      } else {
        if (!allowed.some((p) => matchesPath(p, url.pathname))) unhandled.push(record);
        result = problem(404, `Endpoint ${method} ${url.pathname} not found (mock venue has no handler)`);
      }

      if (isReply(result)) {
        return route.fulfill({ status: result.status, headers, contentType: result.contentType, body: result.body });
      }
      return route.fulfill({ status: 200, headers, json: result });
    },
  );

  return venue;
}

function bodyOf(req: Request): Json {
  try {
    return req.postDataJSON();
  } catch {
    return req.postData();
  }
}

function corsHeaders(req: Request): Record<string, string> {
  return {
    "access-control-allow-origin": req.headers()["origin"] ?? "*",
    "access-control-allow-credentials": "true",
    "access-control-allow-headers": req.headers()["access-control-request-headers"] ?? "*",
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
  };
}

export const test = base.extend<{ venue: MockVenue }>({
  // The fixture callback is named `provide`, not Playwright's usual `use`, so
  // the React Hooks lint rule doesn't mistake it for React's use().
  venue: async ({ page, baseURL }, provide) => {
    await seedConsent(page);
    const venue = await installMockVenue(page, new URL(baseURL!).origin);
    await provide(venue);
    expect(venue.unhandled, "venue requests the mock has no handler for").toEqual([]);
  },
});

export { expect };

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function nameHash(name: string): string {
  return sha256(`mock-asset:${name}`);
}
