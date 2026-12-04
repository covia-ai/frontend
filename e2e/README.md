# Browser end-to-end tests (Playwright)

These specs drive the real app in Chromium against a **mocked venue**, so no
Java venue is needed. Jest (`__tests__/`) covers units and components; this
covers what only a real browser shows: routing, hydration, the SDK's real
requests, and whole user flows.

```bash
pnpm test:e2e                 # mocked venue, headless; reuses a running `pnpm dev` on :3000
pnpm test:e2e:venue           # against a real local venue (below)
pnpm test:e2e:ui              # interactive runner: watch, time-travel, pick locators
pnpm test:e2e -g "catalog"    # tests whose title matches
pnpm exec playwright show-trace test-results/<test>/trace.zip   # after a CI retry
```

If no dev server is running, Playwright starts one. CI builds and serves
production instead (`playwright.config.ts`). Don't run `pnpm build` while
`pnpm dev` is up.

## Writing a test

Import `test` and `expect` from the fixture, not from `@playwright/test`:

```ts
import { expect, operationMeta, problem, test } from "./fixtures/mock-venue";

test("lists the venue's operations", async ({ page, venue }) => {
  venue.setValues({ "v/ops": { json: { assoc: operationMeta("JSON Assoc", "json:assoc") } } });
  await page.goto("/operations");
  await expect(page.getByText("v/ops/json/assoc")).toBeVisible();
  expect(venue.invocations()).toEqual([]);   // page loads must not create jobs
});
```

The `venue` fixture:

| Call | Does |
|---|---|
| `venue.setValues({ "v/ops": {...} })` | Lattice served by the values API (`read`, `list`, `slice`: catalogs, workspace). `covia:write` and `covia:delete` invocations change it, so re-reads see them |
| `venue.signIn()` | Start signed in with a fixed test device key (call before `goto`) |
| `venue.onInvoke((op, input) => ({ status, output }))` | How an invoked job finishes; jobs are then readable and streamed |
| `venue.on("GET", "/api/v1/…", handler)` | Mock or override any route; return JSON, `problem(status, detail)`, or `sse(...events)` |
| `venue.onMcp("tools/list", () => ({ tools }))` | Answer an MCP JSON-RPC method |
| `venue.setAgents([{ agentId, status, … }])` | The user's agents, served by the agent reads (list, info, live stream); no sessions |
| `venue.setJobs([{ id, status, op, … }])` | The user's job history: the job index (`values/list` and `values/slice` on `j`) and the job routes |
| `venue.setSchedules([{ handle, op, time, … }])` | The user's pending scheduled events (`GET /api/v1/schedules`) |
| `venue.setDrives({ notes: { "a.txt": "…", reports: { … } } })` | The user's DLFS drives: drive list, folder listings and file content |
| `venue.setSecrets({ NAME: "value" })` / `venue.secrets` | The user's secrets: names listed, `secret:set` and `DELETE` applied, the job's value redacted to `"HIDDEN"` as the venue does |
| `hitlRequest(id, title, asks, extra?)` | An inbox record as the venue stores it in `h/`. Mount with `setValues({ h: {...}, "v/ops/hitl/respond": operationMeta(...) })`; `hitl:respond` then marks it answered or rejected, and `values/aggregate` counts it for the top bar |
| `venue.requests` / `venue.invocations()` | What the app sent, for asserting request bodies |

**A venue request with no handler fails the test**, listing what was missed.
That is deliberate: add a handler to the fixture (if every page needs it) or
to the test, using the shape the venue really returns (covia `CoviaAPI`,
`ApiErrors`, and the SDK's types). Use `venue.allowUnhandled(path)` only for
requests that are truly irrelevant to the test.

Every other origin (the hosted venues, analytics) is refused as unreachable,
so tests never touch the network.

## Tests against a real venue (`e2e/venue/`)

A second set runs the full stack with nothing mocked: sign-in admitted by the
venue, jobs the venue really ran, failures it really reported. Start a venue
first, from the covia repo, then run them:

```bash
java -jar venue/target/covia.jar local-dev.json   # in ../covia
pnpm test:e2e:venue
```

The venue must be at `http://127.0.0.1:8080` (the local venue dev builds
list), with `users.autoCreate` on, as `local-dev.json` sets. Every other origin
is blocked, so the app can't fall back to a hosted venue. Without a venue
these tests are skipped, and `pnpm test:e2e:venue` fails instead, naming the
command to start one. They don't run in CI.

Import from `./fixtures/real-venue`. Each test gets a fresh device key, so it
runs as a new user: jobs are per user, so tests can't see each other's and run
in parallel against one venue.

```ts
import { expect, jobIds, test } from "../fixtures/real-venue";

test("echo runs on the venue", async ({ page, signIn, user }) => {
  await signIn();                         // open the app as `user`
  await page.goto("/operation/v/test/ops/echo");
  // …drive the UI…
  const [id] = await jobIds(user);        // then check the venue itself
  expect((await user.api.jobs.get(id)).metadata.status).toBe("COMPLETE");
});
```

| Fixture | Is |
|---|---|
| `venueStatus` | The venue's `GET /api/v1/status` (name, DID, version) |
| `user` | A new user: `keyHex`, `did`, and `api`, an SDK `Venue` signed in as them |
| `signIn()` | Open the app already signed in as `user` (call before `goto`) |
| `jobIds(user)` | The user's job ids on the venue |
| `jobOps(user)` | The operation each of those jobs ran: assert on this where no jobs are expected |
| `createAgent(user, id, config?)` | Create an agent for `user` on the venue's test LLM (`TEST_AGENT_CONFIG`) |

HITL requests need no agent: `hitl:request` with no `user` asks the caller,
and its Job waits in INPUT_REQUIRED until answered. For an agent's own ask,
create one on `v/test/ops/askhuman` with `caps` allowing `invoke` on
`<your DID>/v/ops/hitl/request` (an agent without caps can't ask).

Agents need no model credentials here: `TEST_AGENT_CONFIG` runs them on
`v/test/ops/llm`, which answers each chat turn with the user's last message.
Creating an agent through the SDK is itself a job (`agent:create`), so take a
`jobOps` baseline after setup when checking that browsing creates none.

Read what the venue has (`user.api.workspace.read("v/test/ops")`) rather than
hard-coding it, and prefer the venue's `v/test/ops/*` operations (`echo`,
`error`, `delay`, …): they exist for testing and touch nothing outside the venue.

## Conventions

- Locate by role and accessible name (`getByRole("button", { name: "invoke operation" })`),
  else by visible data; add a `data-testid` where neither works. Avoid CSS classes.
- Assert through `expect(...)` (it retries); never `waitForTimeout`.
- Seed data with unique, obvious strings (`"mock-output-7f3a"`) so a match can't be accidental.
- One behaviour per test. Tests run in parallel, each with its own browser context.
- `pnpm exec playwright codegen localhost:3000` records clicks into a draft spec; tidy it after.

## Agent behaviour evals (manual only)

`e2e/evals/` rates what the assistant does on a real venue and, for most scenarios, a real model. It runs by hand with `OPENAI_API_KEY=… pnpm test:evals`, never in CI. It writes `eval-results/<timestamp>.json`. The plan, decisions and progress are in [`evals/PLAN.md`](evals/PLAN.md).
