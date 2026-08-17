# dsh-mesh — technical brief

Build target: run DeepSeek Harness (`dsh`) as an always-on service on several machines,
reach them all from one desktop app, and move sessions between machines.

Everything below was verified against the harness source at `/Users/tim/repos/deepseek-harness`
(read-only reference — DO NOT modify that repo) and against a live `dsh web` on 127.0.0.1:3080.

## 0. Verified environment facts

- `dsh` CLI installed globally: `dsh --version` -> `0.1.0-rc.7`.
- npm **trap**: the `latest` dist-tag on `@deepseek-ai/dsh-*` points at a stale `0.0.1-rc.1`
  line. The real line is **`0.1.0-rc.7`** (what the `dsh` CLI itself depends on).
  ALWAYS pin `0.1.0-rc.7`. Verified present at that version:
  dsh-session, dsh-agent, dsh-attachment, dsh-session-persistence, dsh-api-gateway,
  dsh-typert-protocol, dsh-typert-generator, dsh-client-runtime, dsh-client-ui-slots,
  dsh-brand, dsh-workspace, dsh-client-connection. `@deepseek-ai/cordis` is `4.0.1`.
- Machines (both macOS arm64, both on tailscale):
  - `tims-m5-macbook-pro` — THIS machine. node v25.5.0, pnpm 11.7.0.
  - `tims-macbook-pro` — peer, reachable as `ssh tims-macbook-pro`. node v24.6.0,
    pnpm 9.13.0, homebrew at /opt/homebrew. Non-interactive ssh has NO node on PATH —
    always wrap remote commands in `zsh -lc "..."`.

## 1. Architecture

Three components:

1. **`packages/session-transfer`** — an out-of-tree dsh plugin (host + browser halves).
2. **`apps/desktop`** — an Electron shell: one tab per dsh server, plus an SSH tunnel
   supervisor and a tray icon.
3. **`service/`** — launchd job so `dsh web` runs as a resident service on each machine.

### Why SSH tunnels rather than exposing dsh

dsh binds loopback only. Its `Config.host` is a hard const union `'127.0.0.1' | '0.0.0.0'`
(`packages/host/webserver/src/index.ts:61`) and the CLI additionally hard-rejects
`0.0.0.0` (`packages/bundle/web-app/src/startup.ts:69-71`) because there is **no
authentication layer of any kind** — `session.prompt` is remote-code-execution-grade.

So each peer is reached with `ssh -N -L <localPort>:127.0.0.1:3080 <host>`.
This matters beyond security: the browser page then sees `http://127.0.0.1:<localPort>`,
so the client's `isLoopback` check (`packages/client/connection/src/client/index.ts:106`)
is TRUE and the full settings/credentials/preset plane keeps working against the REMOTE
machine's config. A non-loopback origin instead loses 15 privileged methods to hard 403s
and renders raw `transport failure ... HTTP 403` strings in three settings surfaces.
The server-side `Host`-header fence also passes, so no `--trusted-host` is needed.

## 2. The session-transfer plugin

### The problem it solves

A dsh session is pinned to an absolute `cwd`: it lives in the immutable header, in the
on-disk directory name (`projectKey(header.cwd)`), in the logged system prompt, and in the
sandbox root. Reopening compares it with `!==` and throws `SessionCwdConflict`
(`packages/host/apiproxy/src/api-proxy.ts:1646-1648`). There is a ZIP **export** and no
import. Copying session files between machines is therefore NOT viable.

### The solution: seed a fresh local session

`session.fork` already creates a new session carrying a prefix of another session's events
as a `seed`. Use the same public primitive, but with a LOCAL cwd:

```ts
await ctx.agents.create({
  sessionId: SessionId(`session-${randomUUID()}`),
  seed: importedEvents,          // contiguous from seq 0 — whole log or nothing
  meta: { cwd: localCwd, seedLength: importedEvents.length },
  agentOptions: { provider, model },
  setup: async (agentCtx) => { /* compose preset */ },
})
```

Reference implementation to mirror: the `fork` handler at
`packages/host/apiproxy/src/api-proxy.ts:2362-2445` (its create call is at :2423-2436).
Other in-tree plugins that already call `agents.create` with a seed:
`packages/subagent/subagent-in-process-driver/src/index.ts:132-139` and
`packages/subagent/subagent/src/child-agent.ts:101-119`.

### Transfer direction: PULL, host-side

The browser page is same-origin to its own server and cannot fetch a peer's origin
(the server enforces `Origin == Host` and there are no CORS headers anywhere).
So the pull happens in Node, on the importing machine's host:

machine A host  --HTTP over the SSH tunnel-->  machine B `/api/sessionTransfer/export`

A Node `fetch` to `http://127.0.0.1:<tunnelPort>/api/...` sends `Host: 127.0.0.1:<port>`
(loopback -> passes the fence) and no `Origin` header (optional -> passes). Verified.

### RPC methods to expose (namespace `sessionTransfer`)

- `listSessions()` — local sessions with id, title, cwd, createdAt, event count. Called BY a peer.
- `export(sessionId)` — a serializable transfer bundle. Called BY a peer.
- `peers()` — configured peers from plugin config.
- `listPeer(peerUrl)` — host-side proxy to a peer's `listSessions`.
- `pull({ peerUrl, sessionId, cwd })` — fetch from peer, sanitize, import locally, return new id.

### The transfer bundle

```
{ formatVersion, sourceHeader, events: SessionEvent[], attachments: [{ id, mediaType, base64 }] }
```

Include `SESSION_FORMAT_VERSION` and refuse a mismatch loudly.

### Import pipeline — each step is load-bearing

1. Expand packed chunk rows with `decodeStorageRecord` (public from `@deepseek-ai/dsh-session`).
   Logs contain packed `text-chunks` / `reasoning-chunks` / `tool-call-chunks` rows — you WILL hit these.
2. Filter against `KNOWN_SESSION_EVENT_TYPES` (public). An unknown type without
   `ignorable: true` makes the persistence layer refuse the WHOLE log on read.
3. Close a crash tail with `interruptedTurnClosers` (public). Skipping this can silently
   produce a wedged session.
4. **Strip foreign machine-state events**: `permission/preset`, `sandbox/mode`,
   `approval/policy`. These otherwise ride along and WIN — `pinInitialPermission` treats a
   seeded session as already-initialised and only fills gaps
   (`packages/interaction/permission-presets/src/index.ts:399-428`). Importing a permissive
   foreign preset silently is a security bug. Strip them; the local defaults then apply.
5. **Strip or remap `agent-preset/selected`** — an unresolvable preset id makes
   `presets.resolve` throw `UnknownPresetError`.
6. Re-seq events contiguously from 0. `Session`'s constructor throws unless `seq === index`.
7. Re-save attachments via `ctx.attachments.saveImage({data, mediaType})`. Ids are
   `sha256:<hex>` over the encoded bytes, so re-importing is idempotent and the ids
   already inside the log resolve automatically. Image refs hide in `data.content[]`,
   `data.message.content[]`, `data.inserted[].content[]`, and `data.chunk.block` when
   `chunk.type === 'block-end'`, recursing into nested `tool-result` content.
8. Create the session (call above), then `workspace.attachSession(newId)` so it appears in the UI.

Known-dead on import, by design — surface this honestly in the UI, do not pretend otherwise:
- **spill locators** point at a per-process `mkdtemp` on the source machine; there is no
  retrieval API on the spill seam. Dead.
- **terminal ids** (`pty-1`) come from a process-local counter, so an imported reference can
  silently alias a DIFFERENT live local PTY. Worse than dead.
- absolute paths inside historical tool results still name the source machine's filesystem.

### Plugin packaging (this is what makes it out-of-tree)

`package.json` needs:
- `"dsh": { "bundle": { "patch": "./cordis.patch.yml" } }` so `dsh plugin add` self-mounts it.
- `"dsh": { "client": { "platform": "web", "inject": [...], "immediately": true } }`
  plus an `"./client"` export — the client module registry scans mounted entries for this
  and serves the bundle at `/plugins/<id>/client.js`.
- `"./typert"` and `"./remote"` exports for the strict Typert RPC descriptors.

Host registration is **discovery-driven**: the typert loader scans mounted entries for a
`./typert` export and calls `ctx.typert.register()`. There is no in-tree allow-list.
The gateway claims any two-segment endpoint it knows. On the browser side
`ctx.remote.$mount(contribution)` is public — no entry in `packages/api/remotes` needed.

Generate descriptors with `@deepseek-ai/dsh-typert-generator` (published, exports `./tsdown`).
It needs a `tsconfig.host.json` in this repo; it walks up for one.

**The client bundle wrapper must be hand-rolled** — the harness's `clientBundle` tsdown preset
lives in `packages/client/tsdown.client.ts` and is unpublished. Required output shape:
format `cjs`, platform `browser`, `entryFileNames: 'client.js'`, and this wrapper:

```
banner: window.__ModuleLoader__.load({ id: "<pkg-name>", factory: (require) => {
intro:  var module = { exports: {} }; var exports = module.exports;
footer: return module.exports; } });
```

Externals are limited to the 10 shared platform modules the host provides; anything else
must be inlined. A `require()` outside that set throws at materialization.

### UI

Register into slots via `ctx.slots.register`. Useful keys:
`conversation.session.header.actions` (per-session button — good for "send this session to…"),
`sidebar.footer.action` (good for "pull a session from a peer"), `settings.section` (peer config).

## 3. Desktop app (`apps/desktop`)

Electron. Deliberately thin — it shows each server's own web UI; it must NOT reimplement
harness UI.

- Server list persisted at `~/.dsh-mesh/servers.json`:
  `[{ id, label, kind: 'local'|'ssh', url?, sshHost?, remotePort?, localPort? }]`
- One `WebContentsView` per server, tab bar to switch, lazy-created on first activation.
- **Tunnel supervisor**: for `kind: 'ssh'`, spawn
  `ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -L <localPort>:127.0.0.1:<remotePort> <sshHost>`.
  Health-check by polling `POST /api/host.describe`; restart with backoff; show tab state
  (connecting / up / down) and never silently show a blank page.
- Tray icon; closing the window hides rather than quits, so tunnels survive.
- Do NOT bundle a dsh — it talks to servers over HTTP only.

## 4. Service (`service/`)

launchd job per machine running `dsh web --port <port>`, `RunAtLoad` + `KeepAlive`.
KeepAlive is load-bearing, not optional: an `unhandledRejection` anywhere in the harness is
unconditionally fatal (`packages/boot/app-boot/src/index.ts:578`) and there is no internal
restart logic. dsh is otherwise well-behaved under a supervisor: clean SIGTERM -> exit 0
within a 5s budget, and it prints a parseable readiness line `dsh web: http://127.0.0.1:<port>`.

Ship an `install.sh` that writes the plist, loads it, and verifies readiness.

### Recommended profile patch for a resident/unattended instance

Patch layers live in `$DSH_HOME/profiles/<name>/cordis.patch.yml` (user-owned; the repo's
`verify-cordis-config` never inspects them). **Patch semantics are shallow top-level
assignment, not deep merge — a `config:` block REPLACES that row's entire config.**

- `approval` row -> `policy: 'never'`. Without this an approval request with nobody attached
  parks the turn FOREVER — there is no timeout anywhere in `packages/interaction`.
  `'never'` denies escalations deterministically and lets the turn continue. Do NOT reach for
  the `danger-full-access` preset instead: it also removes sandboxing.
- swap the `directory-picker-auto` row for `directory-picker-browse`. Auto resolves ONCE at
  boot from the bind address; a launchd-started server picks `native` and would pop a file
  dialog on a console nobody is sitting at.
- `api-gateway` row -> `nativeOpen: false`, so "open file" doesn't fire on the wrong machine's desktop.

## 5. Testing

A live server is already running on this machine at 127.0.0.1:3080.

RPC envelope (verified):
```sh
curl -s -X POST http://127.0.0.1:3080/api/session.list \
  -H 'content-type: application/json' \
  -d '{"type":"client-request","rpcId":"r1","method":"session.list","payload":{}}'
# -> {"type":"server-response","rpcId":"r1","result":{"ok":true,"value":{"items":[]}}}
```
Typert endpoints are `POST /api/<namespace>/<method>` with `{args: {...}}` as the payload.

Prove the real thing end to end: install the plugin into a profile with
`dsh plugin --profile <name> add <path>` (a pnpm passthrough), boot `dsh web`, and exercise
the RPC. A unit test that never boots a harness does not count as evidence here.
