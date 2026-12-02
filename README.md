# Breakpoint

Breakpoint is a local-first learning workspace for diagnosing simulated system
outages and practicing system design interviews. The URL-shortener lab uses an
interactive architecture canvas, a deterministic Web Worker simulation, and a
chaos scorecard.

![Breakpoint lab architecture and telemetry](docs/images/lab.png)

The [problem catalog](docs/images/catalog.png) contains **28 playable labs**:
20 architecture labs and eight focused Kafka and Kubernetes exercises.
The [architecture playground](docs/images/playground.png) is an independent
space for experimenting with generic components.

## Run locally

Use Node 22.12–22.x, 24.x, or 26+.

```sh
npm install
npm run dev
```

Open **http://127.0.0.1:3000**. The server binds to loopback and the workspace
API deliberately rejects `localhost` and other hostnames. For a production
build on your own machine, run `npm run build` followed by `npm start`.

```sh
npm run typecheck
npm test
npm run build
```

## Using the workspace

- **Learning hub:** `/problems`, `/roadmap`, `/interviews`, and `/resources`
  provide a searchable problem catalog, a suggested learning path, guided
  interview entry, concept lessons, tracks, and a cheat sheet. The catalog
  includes architecture, Kafka, and Kubernetes exercises; the lessons include links to further
  reading and explicitly call out model limitations.
- **Lab:** `/lab/01` (also `/lab/lab-01-url-shortener`) starts with a client,
  one redirect service, and a small PostgreSQL pool. Pause to change the design;
  connecting a load balancer, scaling the service, and introducing a cache can
  reduce pressure during the viral traffic scenario. Run the simulation, inspect
  telemetry, and submit the design to the chaos suite.
  **Reset simulation** clears the run while keeping the current design.
  Pause and choose **Restore lab** to replace the shared architecture and
  scenario with the original starter; the confirmation explains that the mock
  interview uses the same architecture. Interview notes remain unchanged. Wait
  for the saved indicator before closing the page.
- **Interview:** `/interview/url-shortener` provides a timed practice session
  with staged prompts, notes, a shared architecture, and self-reflection.
  Interview twists are prompts rather than injected simulation failures. The
  self-reflection is not a hiring assessment.
- **Playground:** `/playground` is an independent browser-local draft for
  building a generic architecture, changing offered load, inspecting modeled
  bottleneck signals, and injecting failures. Reset simulation keeps the design;
  **Restore starter** replaces it with a single client and default load.
  Backups and restores are isolated from the lab and interview workspaces.
  Replay history and live injections are not saved.
- **Kafka and Kubernetes:** Four focused exercises for each domain use their
  own simplified simulations, separate from the architecture canvas and its
  chaos suite. They do not connect to a real cluster or simulate every feature
  of these systems. Their settings exist only in page memory; they are not saved
  locally or included in cloud sync, and are lost on reload or navigation.

The URL-shortener lab and interview edit **the same architecture**. Labs 02–20
each have an independent saved architecture and a single graded scenario;
their visible p99, error, throughput, and cost targets are assessed after the
run. The six-case chaos suite applies only to the URL-shortener lab.
Trial graphs, scenarios, and interview notes are saved in this browser using
IndexedDB. Browser storage can be cleared or evicted, and private browsing may
remove it when the session ends. When learner access is configured, an
administrator-issued name and key allow explicit upload and download of lab
and playground workspaces. Sync is manual, not collaboration or automatic
backup. Review the confirmation before replacing either copy. Cloud revisions
prevent a stale upload from silently overwriting a newer one. Learner access is
disabled by default if the deployment is not configured.

Existing local-server files in `data/workspace.json`, `data/lab-02.json`, and
`data/lab-03.json` are not modified by the trial workspace. To import them,
start a trusted local development server with
`BREAKPOINT_LOCAL_WORKSPACE=1 npm run dev`, then open a lab at
`http://127.0.0.1:3000` and choose **Import old local workspace**. Importing
lab 01 also copies interview notes. The action replaces that lab's browser draft
after confirmation; it does not delete or change the old file. Wait for the
saved indicator.
Simulation runs, telemetry, and scorecards are transient and are not restored
after reload. Interviews reopen paused; time away from the page is not counted.

Autosave is debounced. Wait for the saved indicator before closing the page;
abrupt closure can lose pending edits. If another tab changes the workspace,
the app reports a revision conflict and retains the unsaved local draft until
you explicitly reload or otherwise recover it. Incomplete architectures can be
saved, but the worker validates them before a run.

Use **Download backup** in a lab to save its current draft as a JSON file,
including interview notes. Keep the file somewhere safe: it is not encrypted.
To restore it, open the same lab, pause the simulation, wait until the workspace
is saved, and choose **Restore backup**. Confirming replaces that lab's local
draft; lab 01 also replaces its shared interview notes. If another tab has
saved a newer revision, the restored draft reports a conflict rather than
overwriting that tab's changes. Backups do not include simulation history or
scorecards.

The legacy import API is disabled by default, in production builds, and on
recognized hosted platforms. The opt-in is intended only for a trusted local
development machine; never enable it on a publicly reachable server. Browser
trial mode does not require this API.

## Learner access and administration

A private database schema has been prepared for access keys, sessions,
administrator membership, and per-lab cloud workspaces. In the Supabase SQL
Editor, run `SELECT table_schema, table_name FROM information_schema.tables
WHERE table_schema = 'breakpoint_private';` to see the tables. They do not appear
under the default `public` schema.

The `/admin` page uses Supabase Auth and authorized database functions to create,
revoke, and replace learner keys. Each key is displayed only once. Replacement
preserves the learner's cloud work and revokes existing sessions; establish the
learner's identity before replacing a key. Learners sign in at `/sign-in` using
their issued name and key. Sessions expire after seven days and are limited to
ten active sessions per learner. Revocation is checked on protected operations.
Issued keys are recorded in `breakpoint_private.access_keys`, including the
learner name and creation, expiration, and revocation timestamps. Only a
one-way digest is stored, not the original key. To inspect key metadata in the
Supabase SQL Editor without exposing credential digests, run:

```sql
SELECT id, display_name, created_at, expires_at, revoked_at
FROM breakpoint_private.access_keys
ORDER BY created_at DESC;
```

Use the Breakpoint admin page to create and revoke keys rather than editing
rows or exposing the private schema through the public Data API.

To establish an administrator, create a confirmed user in Supabase Dashboard >
Authentication > Users, copy its UUID, and run locally:

```sh
npm run db:grant-admin -- USER_UUID
```

Sign in at `/admin` with that user's email and password. A normal authenticated
Supabase user is not an administrator unless explicitly granted membership.
To revoke administrator status, delete its membership from
`breakpoint_private.administrators` using a privileged database session.
Invited administrators can set their password at `/admin/setup`; the complete
setup URL must be allowed in Supabase Auth's redirect URL settings.

The migration uses `SUPABASE_DB_HOST`, `SUPABASE_DB_USER`,
`SUPABASE_DB_PASSWORD`, and `SUPABASE_DB_CA_FILE` from the ignored `.env.local`.
The CA must be downloaded from the project's Supabase dashboard; TLS certificate
and hostname verification remain enabled. `npm run db:foundation -- --check`
validates a new installation in a rolled-back transaction; `npm run db:foundation`
applies it and refuses to overwrite a schema with an unknown migration checksum.
The key-management functions are installed with `npm run db:admin`; use
`npm run db:admin -- --check` to validate an unapplied migration in a rollback.
The database password is for this administrative migration only; do not put it
in public variables, client code, or a Vercel deployment.

The learner database migration has been applied to the configured project and
its runtime role has restricted privileges. For a different project, the
foundation, admin, and learner migrations must be reviewed and installed there
first; the learner rollout script requires a verified backup. Keep database
backups private. The existing archive's affected Breakpoint tables were restored
and compared, but a full-project disaster recovery restore has not been tested.
See [learner access](docs/learner-sign-in.md) and
[cloud sync](docs/cloud-sync-foundation.md).

## Deploy to Vercel

1. Rotate any database passwords or Supabase secret keys previously shared in
   chat, and rotate or revoke any other exposed credentials. Never commit
   `.env` files, private backups, database URLs, or secret keys. Review the
   repository contents before pushing.
2. Push this project to GitHub and import it into Vercel as a Next.js project.
   Select a Node version supported by `package.json`. Set
   `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for
   the admin UI. These two values are public; do not put private credentials in
   any `NEXT_PUBLIC_` variable.
3. Configure the following **server-only** environment variables for the
   production environment:

   | Variable | Value |
   | --- | --- |
   | `BREAKPOINT_LEARNER_ACCESS` | `enabled` |
   | `BREAKPOINT_DATABASE_URL` | Supabase **transaction pooler** URL using the restricted Breakpoint runtime role and its password, port `6543`; omit SSL query parameters. For this configured project, the ignored `.env.breakpoint-runtime.local` contains the role credentials; use the transaction-pooler host from Supabase Dashboard > Connect. |
   | `BREAKPOINT_DATABASE_CA` | Full trusted PostgreSQL CA PEM, including the BEGIN and END lines; obtain it from the Supabase dashboard. |
   | `BREAKPOINT_ALLOWED_ORIGIN` | Exact canonical HTTPS origin, e.g. `https://your-domain.example`, without a trailing slash. |
   | `BREAKPOINT_RATE_LIMIT_SECRET` | New random 32-byte secret encoded as 64 lowercase hex characters; generate securely, e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. |

4. In Vercel project settings enable **Automatically expose System Environment
   Variables** so `VERCEL=1` is available. The runtime trusts Vercel's
   `x-vercel-forwarded-for` boundary and fails closed outside its expected
   environment. A custom proxy needs a separate security review. Keep learner
   access disabled in preview deployments unless their exact origin is
   explicitly configured; one fixed origin cannot serve arbitrary preview URLs.
5. Deploy, create or authorize an admin, and issue a test learner key. On the
   canonical domain, check sign-in, upload/download on another browser, stale
   revision handling, sign-out, and revocation. Check Vercel logs without
   logging keys or sessions. The Vercel deployment and its network/proxy
   boundary have not yet been verified; complete those checks before inviting
   users.

## Local data recovery

The server writes each workspace through an atomic, synced file replacement and
uses a separate lock to coordinate writes. A crash can leave `data/workspace.lock`
or a lab-specific `data/lab-02.lock`-style lock behind.
If the UI reports an abandoned lock, stop all local Breakpoint servers and
verify that the PID recorded in that lock is no longer running before manually
removing **that lock file only**. Never remove an active lock.

If the workspace file is corrupt or has an unsupported schema version, loading
fails without overwriting it. Back up `data/workspace.json` before any manual
recovery. If a save reports an uncertain storage error, it may already have
reached disk; reload and check rather than assuming it failed.

## Simulation and grading

The starter incident begins at 50 requests/second and reaches 1,800 during the
viral spike. The repaired example uses a round-robin load balancer, four API
replicas, Redis cache-aside with singleflight, and a larger PostgreSQL pool with
a read replica. Baseline p99 is targeted at 50 ms or less with zero errors; the
spike error target is at most 0.5%. The suite also checks a cold cache, a monthly
budget, and additional failure scenarios.

The simulation runs at 100 ms ticks in a Web Worker. It uses seeded request
generation, directed routing, bounded queues and timeouts, finite cache memory,
TTL, and whole-window verdicts. The grader finds a reachable cache-aside path
rather than relying on a particular node ID. The engine rejects workloads beyond
its estimated work limit rather than attempting an unbounded run.

This is an **educational model**, not a production capacity planner. Component
behavior and cloud prices are simplified estimates. The work limit is a
conservative estimate, not a hard runtime or memory guarantee; real systems
require measured workloads and production-grade observability.
The playground uses generic nodes, not vendor-specific infrastructure. Kafka,
Kubernetes, CloudFront, and API Gateway are not simulated in the playground;
its queue is not an asynchronous messaging model. The separate Kafka and
Kubernetes labs use simplified domain-specific models. AI suggestions are not available.

## Authoring playable labs

New labs should teach a distinct decision, not just repeat an existing incident
with renamed components or different traffic. Describe the user impact, workload,
measured targets and observation window, and link to a relevant concept. Include
a trade-off or changed condition that distinguishes a robust repair from a
superficial one, and explain relevant simulator limitations in the lab.

Before publishing, verify that the starter fails for the intended reason and
that a repair achievable through the UI passes. Test meaningful counterexamples,
deterministic replay, reset, and independent workspace persistence. Do not label
concepts such as Kafka consumer rebalancing, Kubernetes scheduling, replication
lag, or asynchronous queue processing as playable unless the claimed behavior
is actually modeled and tested. Prices are illustrative, not cloud quotes.

## Project structure

- `components/` — lab and interview workspaces.
- `lib/workspace/` and `app/api/workspace/` — local, versioned workspace
  persistence, validation, and conflict handling.
- `lib/simulation/` — deterministic engine, worker protocol, and chaos grader.
- `scenarios/` — URL-shortener seed and reusable scenarios.
- `@types/simulation.ts` — shared simulation contracts.



