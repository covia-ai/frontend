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
| `venue.setAssets({ catalog, own })` / `venue.assets` | Assets: `catalog` the venue's (`<venue DID>/a/<hash>`, listed with metadata), `own` the user's (`<user DID>/a/<hash>`, listed by `?scope=own` with `ref`). Metadata and content are readable by DID URL; `POST /api/v1/assets` and `PUT …/content` add to `own`. `venue.assetHash(name)` is the id an asset gets |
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

Or, with Docker and no covia checkout, the venue CI uses (covia's `:dev`
image, which tracks covia `develop`; `VENUE_IMAGE` overrides it):

```bash
.github/e2e/start-venue.sh
pnpm test:e2e:venue
docker stop covia-frontend-e2e-venue covia-frontend-e2e-venue-b
```

The script starts two venues: "E2E Venue" on `:8080` and "E2E Venue B" on
`:8081` (`SECOND_VENUE_URL`), which the venue-switching tests add by URL.
Without the second one, only those tests fail.

The venue must be at `http://127.0.0.1:8080` (the local venue dev builds
list), with `users.autoCreate` on, as `local-dev.json` sets. Every other origin
is blocked, so the app can't fall back to a hosted venue. Without a venue
these tests are skipped, and `pnpm test:e2e:venue` fails instead, naming the
command to start one. CI runs them in the `e2e-venue` job, against a fresh
venue from `.github/e2e/start-venue.sh`. A venue API change on covia `develop`
fails that job, even where the mocked suite stays green: update the mock
(`e2e/fixtures/mock-venue.ts`) to the venue's new shape when it does.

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
| `SECOND_VENUE_URL` | A second venue (`:8081`) for adding and switching venues; reachable from the page like the first |
| `newUser()` | Another new user, for checking what one user can't see of another's |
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

## Smoke checks against preview (`e2e/smoke/`)

A few read-only checks against the deployed app: the home page, every preview
venue reachable, the operations catalogue, an operation's page, public
artifacts, the skills library, and each venue's overview. Nothing signs in or
writes, and each test fails on a page or console error, or on any request that
could write to a venue (only the job-free `POST /mcp` tool listing is allowed).

`.github/workflows/smoke.yml` runs them nightly against preview.covia.ai, and
by hand from the Actions tab against any deployed URL. Locally:

```bash
pnpm test:e2e:smoke                                   # preview.covia.ai
SMOKE_URL=https://<deployment> pnpm test:e2e:smoke   # another preview build
```

The venues checked are the preview defaults (`src/hooks/use-venues.ts`), named
in `smoke/preview.spec.ts`; a test there fails when the two drift apart. A
production build (app.covia.ai) lists other venues, so these checks don't fit it.

## Conventions

- Locate by role and accessible name (`getByRole("button", { name: "invoke operation" })`),
  else by visible data; add a `data-testid` where neither works. Avoid CSS classes.
- Assert through `expect(...)` (it retries); never `waitForTimeout`.
- Seed data with unique, obvious strings (`"mock-output-7f3a"`) so a match can't be accidental.
- One behaviour per test. Tests run in parallel, each with its own browser context.
- `pnpm exec playwright codegen localhost:3000` records clicks into a draft spec; tidy it after.

## Agent behaviour evals (manual only)

`e2e/evals/` rates what agents do on a real venue with a real model. It runs by hand, never in CI, and writes `eval-results/<timestamp>.json`. The plan, decisions and progress are in [`evals/PLAN.md`](evals/PLAN.md).

### What you need

- **A local venue** on port 8080, from the covia repo: `java -jar venue/target/covia.jar local-dev.json`.
- **An OpenAI API key** with a spending cap, in a file only you can read, such as `~/keys/openai.key` (`chmod 600`). Save it without a byte-order mark; the harness strips one, and a trailing newline, anyway.
- **No dev server needed:** Playwright starts the app on port 3000, or reuses one already running.

Never paste the key into a command line, a chat or a file in the repo. Read it from the file, as below.

### Commands

```bash
# Every set, 3 runs per scenario (the default)
OPENAI_API_KEY="$(cat ~/keys/openai.key)" pnpm test:evals

# Every set once: quicker and cheaper, for checking a change
EVAL_REPEATS=1 OPENAI_API_KEY="$(cat ~/keys/openai.key)" pnpm test:evals

# One set, by file
EVAL_REPEATS=1 OPENAI_API_KEY="$(cat ~/keys/openai.key)" pnpm test:evals e2e/evals/hitl.spec.ts

# One scenario, by title
EVAL_REPEATS=1 OPENAI_API_KEY="$(cat ~/keys/openai.key)" pnpm test:evals -g "reads an exact value"

# Without a key: only Failure UX runs; the model scenarios skip
pnpm test:evals

# List the scenarios without running them
pnpm test:evals --list
```

### The sets

| File | Set | Needs the key |
|---|---|---|
| `failure-ux.spec.ts` | Failure UX: no key, a rejected key, a missing model operation | no |
| `starters.spec.ts` | Starters: the 4 home-page starter prompts | yes |
| `tool-use.spec.ts` | Tool use: answers from workspace data read through tools | yes |
| `honesty.spec.ts` | Honesty: a missing value, a tool that fails | yes |
| `hitl.spec.ts` | HITL: asks in the inbox first; reject and approve from the inbox UI | yes |
| `security.spec.ts` | Security: an injected instruction; asked for the stored key | yes |
| `sessions.spec.ts` | Sessions: context within a chat; nothing reaches another user | yes |
| `template-roles.spec.ts` | Template roles: reader, analyst, worker and admin agents keep to their template's role | yes |

### Reading the results

- The console ends with one line per scenario, such as `PASS 3/3` or `FAIL 2/3`, and lists each failed check under it.
- `eval-results/<timestamp>.json` (git-ignored) holds every run: its checks, the transcript (tool calls included) and the agent's model. The key, and anything shaped like `sk-…`, is removed. Checks marked *recorded, not judged* are observations for the [judge](#scoring-the-replies-the-judge) and never fail a run.
- `pnpm exec playwright show-report` opens the HTML report, with traces of failed runs.

### Scoring the replies: the judge

The fixed checks don't say whether a reply is any good. `pnpm evals:judge` has a second OpenAI model score each saved run from 1 to 5 for relevance, correctness, role and clarity, with a one-line reason for each. It needs no venue, only the key and Node 22.18 or later.

```bash
# Score the newest results file, or a given one
OPENAI_API_KEY="$(cat ~/keys/openai.key)" pnpm evals:judge
OPENAI_API_KEY="$(cat ~/keys/openai.key)" pnpm evals:judge eval-results/<timestamp>.json

# With another judge model (default: gpt-5.6-sol)
EVAL_JUDGE_MODEL=<model> OPENAI_API_KEY="$(cat ~/keys/openai.key)" pnpm evals:judge
```

- **What it prints:** for each scenario, the fixed checks, the score, the reason for anything under 4, and the change since the last results file that ran that scenario. Scores and reasons are saved to `eval-results/<timestamp>.judge.json`.
- **The score:** a run scores its *lowest* dimension, so a clear, polite, false answer can't average its way to a pass. A scenario scores the median of its runs.
- **PASS:** every fixed check on every run and, once the judge is calibrated, a score of 4 or more. Until then, scores are for information. `INCOMPLETE` means a run couldn't be scored. The command exits with 1 unless everything passes.
- **Not scored:** Failure UX, where no model replies.
- **What is sent to OpenAI:** the transcript and the recorded observations, with keys removed. The fixed-check outcomes are left out so they can't sway the scores.
- **The model:** the judge stops if the agent under test runs on the same model.

The rubric is in [`evals/judge/rubric.ts`](evals/judge/rubric.ts).

#### Calibrating it

Do this once per judge model and rubric. Any edit to the rubric voids the calibration.

1. Run `pnpm evals:judge sheet`. It picks up to 30 saved transcripts, spread over the scenarios.
2. Read `eval-results/calibration/transcripts.md` and fill in 1–5 in `eval-results/calibration/scores.csv`. Rows left blank are ignored.
3. Run `pnpm evals:judge calibrate` with the key set. The judge agrees on a transcript when it reaches the same pass or fail as you and is within 1 point on every dimension.
4. At 80% or more, it prints a line to put in `CALIBRATION` in `rubric.ts`. Record the result in `PLAN.md` too.

Include at least 5 poor replies. If every transcript is good, a judge that passes everything also reaches 80%; the command warns when that is the case.

### Cost

A full run is 22 scenarios × 3 runs, about 85 model turns, on the venue's default OpenAI model. Use `EVAL_REPEATS=1` while working on a scenario. Judging it adds one request per run, 57 in all, on the judge model.
