# Verification record

Date: 2026-08-18 (Australia/Sydney)

## Result

The package compiles, its strict Host/Remote descriptors generate, its browser wrapper is present, its ordered import-pipeline tests pass, and `dsh plugin add` installs the package and composes its patch in two isolated profiles.

**The required live HTTP and two-instance transfer proof was not completed.** This execution environment rejects every local TCP `listen` with `EPERM`. The brief's pre-existing server at `127.0.0.1:3080` was also not running/reachable. Consequently no `sessionTransfer` endpoint response and no real source-to-destination session transfer is claimed below.

## Toolchain and pre-existing server

```console
$ dsh --version
0.1.0-rc.7

$ curl -sS --max-time 2 -X POST http://127.0.0.1:3080/api/session.list \
    -H 'content-type: application/json' \
    -d '{"type":"client-request","rpcId":"baseline","method":"session.list","payload":{}}'
curl: (7) Failed to connect to 127.0.0.1 port 3080 after 0 ms: Couldn't connect to server
```

## Build and package checks

The strict descriptor generator was invoked through the committed `tsdown.config.ts` hook and produced both artifacts:

```console
$ node --experimental-strip-types --input-type=module -e \
    "const config=(await import('./tsdown.config.ts')).default; config[0].plugins[0].buildStart(); console.log('generated through tsdown config hook')"
generated through tsdown config hook

$ wc -c lib/typert.host.js lib/typert.remote-client.js
    8724 lib/typert.host.js
    8664 lib/typert.remote-client.js
   17388 total
```

The command used a temporary local module-resolution shim because the sandbox could not download the pinned generator package; the shim pointed at the locally compiled reference-checkout generator (whose manifest is `0.1.0-rc.5`) and was removed afterward. `package.json` and the real build config pin and import `0.1.0-rc.7`, but that exact generator could not be executed here. The committed package artifacts were then bundled locally and syntax-checked. A complete `tsdown` CLI build could not be run because `tsdown` itself was not present in the offline cache.

```console
$ ./node_modules/.bin/tsc -p tsconfig.json --pretty false
# exit 0

$ node --check lib/index.js && node --check lib/client.js
# exit 0

$ npm_config_cache=/private/tmp/session-transfer-npm-cache npm pack --dry-run
npm notice 📦  @timoconnellaus/dsh-session-transfer@0.1.0
npm notice Tarball Contents
npm notice 4.7kB README.md
npm notice 152B cordis.patch.yml
npm notice 152.4kB lib/client.js
npm notice 397.2kB lib/client.js.map
npm notice 19.8kB lib/index.js
npm notice 123B lib/typert.host.d.ts
npm notice 8.7kB lib/typert.host.js
npm notice 1.6kB lib/typert.remote-client.d.ts
npm notice 298B lib/typert.remote-client.d.ts.map
npm notice 8.7kB lib/typert.remote-client.js
npm notice 531B lib/types/client/index.d.ts
npm notice 2.2kB lib/types/index.d.ts
npm notice 1.7kB lib/types/transfer.d.ts
npm notice 3.6kB lib/types/types.d.ts
npm notice 11B lib/types/types.js
npm notice total files: 16
```

The generated Host descriptor contains all five strict invocations: `sessionTransfer/export`, `listPeer`, `listSessions`, `peers`, and `pull`. Its transfer schema accepts ordinary events and all three packed-row tags (`text-chunks`, `reasoning-chunks`, and `tool-call-chunks`). The generated browser contribution contains the same five descriptors and packed-row union. `lib/client.js` begins with the required `window.__ModuleLoader__.load(...)` wrapper; it contains no runtime `require(...)` edges beyond the shared-module mechanism.

## Pipeline tests

```console
$ npm test
> @timoconnellaus/dsh-session-transfer@0.1.0 test
> node --test tests/*.spec.ts

# Subtest: prepareImportedSeed
    ok 1 - expands packed chunk rows before event filtering
    ok 2 - closes an interrupted source turn before creating the seed
    ok 3 - strips foreign authority and preset state, then re-sequences retained events
    ok 4 - refuses a transfer format mismatch before importing
    ok 5 - refuses a required event type the local harness cannot interpret
    ok 6 - refuses a log reference whose target was removed by security filtering
    ok 7 - refuses a missing attachment instead of leaving a dead content reference
    ok 8 - re-saves a present attachment and preserves its content address
# tests 8
# suites 1
# pass 8
# fail 0
```

## Real `dsh plugin` installation

The requested command against the ambient home could not create a profile because that location is outside the writable sandbox:

```console
$ dsh plugin --profile mesh add /Users/tim/repos/dsh-mesh/packages/session-transfer
Error: EPERM: operation not permitted, mkdir '/Users/tim/.dsh/profiles/mesh'
```

The same real CLI installation was then run with isolated writable Harness homes:

```console
$ DSH_HOME=/private/tmp/dsh-session-transfer-source \
    dsh plugin --profile mesh add /Users/tim/repos/dsh-mesh/packages/session-transfer
dsh: initialized profile mesh at /private/tmp/dsh-session-transfer-source/profiles/mesh
dependencies:
+ @timoconnellaus/dsh-session-transfer link:/Users/tim/repos/dsh-mesh/packages/session-transfer
Already up to date
Done in 145ms using pnpm v10.23.0

$ DSH_HOME=/private/tmp/dsh-session-transfer-target \
    dsh plugin --profile mesh-target add /Users/tim/repos/dsh-mesh/packages/session-transfer
dsh: initialized profile mesh-target at /private/tmp/dsh-session-transfer-target/profiles/mesh-target
dependencies:
+ @timoconnellaus/dsh-session-transfer link:/Users/tim/repos/dsh-mesh/packages/session-transfer
Already up to date
Done in 129ms using pnpm v10.23.0
```

After adding the locally installed `@deepseek-ai/dsh-web-app` bundle to each custom profile, `--dump-config` showed the self-mounted source row:

```console
# == @timoconnellaus/dsh-session-transfer
- id: session-transfer
  name: '@timoconnellaus/dsh-session-transfer'
  config:
    peers: []
    requestTimeoutMs: 30000
```

The target was given a temporary final patch layer. Its real composed output was:

```console
# == @timoconnellaus/dsh-session-transfer, patched by .../.verification-target.yml
- id: session-transfer
  name: '@timoconnellaus/dsh-session-transfer'
  config:
    peers:
      - name: source
        url: http://127.0.0.1:3090
```

The temporary verification patch was deleted after this check.

## Live-server blocker

Both actual profile boots reached the Harness webserver bind and failed there:

```console
$ DSH_HOME=/private/tmp/dsh-session-transfer-source dsh --profile mesh --port 3090
Error: dsh: plugin tree failed to load: failed to apply loader entry include (cordis:include): failed to apply loader entry webserver (@deepseek-ai/dsh-host-webserver): listen EPERM: operation not permitted 127.0.0.1:3090
Error: listen EPERM: operation not permitted 127.0.0.1:3090

$ DSH_HOME=/private/tmp/dsh-session-transfer-target \
    dsh --profile mesh-target \
    --patch /Users/tim/repos/dsh-mesh/packages/session-transfer/.verification-target.yml \
    --port 3091
Error: dsh: plugin tree failed to load: failed to apply loader entry include (cordis:include): failed to apply loader entry webserver (@deepseek-ai/dsh-host-webserver): listen EPERM: operation not permitted 127.0.0.1:3091
Error: listen EPERM: operation not permitted 127.0.0.1:3091
```

As expected after the failed bind, the endpoint probe had no server to contact:

```console
$ curl -sS --max-time 2 -X POST http://127.0.0.1:3090/api/sessionTransfer/listSessions \
    -H 'content-type: application/json' \
    -d '{"type":"client-request","rpcId":"verify-listSessions","method":"sessionTransfer/listSessions","payload":{"args":{}}}'
curl: (7) Failed to connect to 127.0.0.1 port 3090 after 0 ms: Couldn't connect to server

$ curl -sS --max-time 2 -X POST http://127.0.0.1:3090/api/sessionTransfer/peers \
    -H 'content-type: application/json' \
    -d '{"type":"client-request","rpcId":"verify-peers","method":"sessionTransfer/peers","payload":{"args":{}}}'
curl: (7) Failed to connect to 127.0.0.1 port 3090 after 0 ms: Couldn't connect to server
```

Therefore the outstanding acceptance work is explicit: boot 3090 and 3091 in an environment that permits loopback listeners, call all five endpoints with the Harness envelope, create a source transcript, pull it to a different absolute cwd, and compare the exported/imported transcript while confirming the ids differ.

---

# Live verification (completed outside the build sandbox)

The build agent could not bind TCP sockets, resolve DNS, or reach the peer host, so the
sections above stop short of live proof. Those proofs were completed afterwards on the real
machines. Commands and unedited output follow.

## Toolchain actually used

The package was rebuilt from clean with the **real pinned `0.1.0-rc.7` generator** (not the
`0.1.0-rc.5` shim the build agent had to fall back on) after a full workspace install:

```console
$ rm -rf lib && pnpm build
ℹ [@timoconnellaus/dsh-session-transfer] [ESM] lib/index.js  19.76 kB
✔ [@timoconnellaus/dsh-session-transfer] Build complete in 537ms
ℹ [@timoconnellaus/dsh-session-transfer/client] [CJS] lib/client.js  151.70 kB
✔ [@timoconnellaus/dsh-session-transfer/client] Build complete in 550ms

$ head -c 120 lib/client.js
window.__ModuleLoader__.load({
	id: "@timoconnellaus/dsh-session-transfer",
	factory: (require) => {
```

## Two real machines

- `tims-m5-macbook-pro` (importer) — `dsh web` on 127.0.0.1:3080, plugin installed into the
  `web` profile from the workspace path.
- `tims-macbook-pro` (source) — `dsh web` on its own 127.0.0.1:3080, reached from the importer
  at 127.0.0.1:3081 through `ssh -N -L 3081:127.0.0.1:3080 tims-macbook-pro`.

Plugin composition on the importer, from the real CLI:

```console
$ dsh --profile web --dump-config | grep -A6 'id: session-transfer'
- id: session-transfer
  name: '@timoconnellaus/dsh-session-transfer'
  config:
    peers:
      - name: peer-macbook
        url: http://127.0.0.1:3081
    requestTimeoutMs: 30000
```

## Out-of-tree Typert endpoints answer live

```console
$ curl -s -X POST http://127.0.0.1:3080/api/sessionTransfer/peers \
    -d '{"type":"client-request","rpcId":"v1","method":"sessionTransfer/peers","payload":{"args":{}}}'
{"result":{"ok":true,"value":[{"name":"peer-macbook","url":"http://127.0.0.1:3081"}]}}
```

This is the load-bearing architectural claim: an out-of-tree npm package added new RPC
methods to the harness with **zero** modification to the harness itself.

Strict descriptor validation is genuinely enforced — an incorrect argument shape is refused
before dispatch:

```console
typert gateway: sessionTransfer/pull: args fields do not match the descriptor:
missing "request"; unexpected "peerUrl", "sessionId", "cwd"
```

## The real cross-machine transfer

Source session on the peer, listed through the peer's own plugin over the tunnel:

```console
$ curl -s -X POST http://127.0.0.1:3081/api/sessionTransfer/listSessions ...
{"result":{"ok":true,"value":[{"id":"session-7161422a-60f0-455e-8f47-fe1d8b3b4551",
 "title":"First message on the peer","cwd":"/Users/tim/peer-project",
 "createdAt":1787007767944,"eventCount":26}]}}
```

`/Users/tim/peer-project` exists **only** on the peer, so this is a genuine cwd-rewrite test.

```console
$ curl -s -X POST http://127.0.0.1:3080/api/sessionTransfer/pull \
    -d '{...,"payload":{"args":{"request":{"peerUrl":"http://127.0.0.1:3081",
        "sessionId":"session-7161422a-60f0-455e-8f47-fe1d8b3b4551",
        "cwd":"/Users/tim/repos/dsh-mesh"}}}}'
{"result":{"ok":true,"value":{"sessionId":"session-ce3c984f-3405-4dce-8d87-d87be0095bb0",
 "importedEventCount":23,"importedAttachmentCount":0}}}
```

26 source events in, 23 imported: the three stripped are exactly the foreign authority events.

## The imported session, inspected on the importer

```
session/end-seed at seq 23 (at/below = seeded from peer; above = local)

 SEED    0 agent/inbox/spliced          SEED   14 agent/inbox/spliced
 SEED    1 turn/start                   SEED   15 turn/start
 SEED    2 agent/inbox/spliced          SEED   16 agent/inbox/spliced
 SEED    3 step/start                   SEED   17 step/start
 SEED    4 user/message                 SEED   18 user/message
 SEED    5 user/message                 SEED   19 request/header
 SEED    6 user/message                 SEED   20 assistant/chunk
 SEED    7 session/title                SEED   21 step/end
 SEED    8 request/header               SEED   22 turn/end
 SEED    9 request/context              SEED   23 session/end-seed
 SEED   10 session/title-llm-request    LOCAL  24 permission/preset {"preset":"workspace-write"}
 SEED   11 assistant/chunk              LOCAL  25 sandbox/mode     {"mode":"workspace-write"}
 SEED   12 step/end                     LOCAL  26 approval/policy  {"policy":"ask"}
 SEED   13 turn/end
```

Every acceptance criterion, checked:

| Criterion | Result |
|---|---|
| New session id differs from source | `session-ce3c984f-…` vs `session-7161422a-…` |
| Header carries the **local** cwd | `/Users/tim/repos/dsh-mesh` |
| Stored under the local project key | `~/.dsh/sessions/--Users-tim-repos-dsh-mesh--/session-ce3c984f-…` |
| Transcript intact | `"First message on the peer machine. Remember the number 4417."` and `"Second message, still on the peer machine."` both present |
| Seed re-sequenced contiguously from 0 | seq 0–22, `session/end-seed` at 23 |
| Foreign authority state stripped | zero `permission/preset` / `sandbox/mode` / `approval/policy` in the seed region |
| Local authority applied instead | emitted locally at seq 24–26 |
| No `SessionCwdConflict` | session opens and reads back normally |

## Deployment finding: install from a packed tarball, not a path

Installing on the peer by path produced a pnpm `link:` to a directory whose `node_modules`
had not been copied, and the harness refused to boot — correctly and loudly:

```console
Error: failed to import loader entry session-transfer (@timoconnellaus/dsh-session-transfer):
Cannot find package '@deepseek-ai/dsh-session' imported from .../lib/index.js
```

`npm pack` + `dsh plugin --profile web add -w <tarball>` resolves dependencies properly and is
the correct distribution path. On pnpm 9 the `-w` flag is required because the dsh profile
directory contains a `pnpm-workspace.yaml`; `dsh plugin` forwards arguments to pnpm verbatim,
so passing it works.

## Still not proven here

- No attachment actually crossed (`importedAttachmentCount: 0`) — the fixture had no images.
  The attachment path remains covered only by the synthetic tests above.
- No packed chunk rows were present in the fixture log, so `decodeStorageRecord` is exercised
  only synthetically. Producing them needs a working model, and no API key is available.
