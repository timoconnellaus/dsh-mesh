# Desktop verification

Run on 2026-08-18 in `/Users/tim/repos/dsh-mesh`.

## Environment and expected live target

```console
$ dsh --version
0.1.0-rc.7

$ curl -sS -X POST http://127.0.0.1:3080/api/host.describe \
    -H 'content-type: application/json' \
    -d '{"type":"client-request","rpcId":"verify","method":"host.describe","payload":{}}'
curl: (7) Failed to connect to 127.0.0.1 port 3080 after 0 ms: Couldn't connect to server
```

The server described as already running in the task was not listening when verification began.

An isolated replacement was attempted with its state under `/tmp`:

```console
$ DSH_HOME=/tmp/dsh-mesh-electron-home dsh web --port 3080
Error: dsh: plugin tree failed to load: ... listen EPERM: operation not permitted 127.0.0.1:3080
```

The execution sandbox denies socket binding, so it was not possible to replace the missing target from this run.

## Automated checks

```console
$ node --test apps/desktop/test/*.test.js
✔ writes the sensible local default on first run
✔ rejects non-loopback local URLs
✔ rejects IDs and tunnel ports that would collide
✔ uses the brief-required ssh invocation
✔ reports down with a retry delay when health check fails
✔ surfaces ssh exit detail instead of leaving a blank endpoint
ℹ tests 6
ℹ pass 6
ℹ fail 0

$ node --check apps/desktop/src/main.js
$ node --check apps/desktop/src/config.js
$ node --check apps/desktop/src/supervisor.js
$ node --check apps/desktop/src/renderer.js
$ node --check apps/desktop/src/preload.cjs
```

The SSH argument test asserts this exact argv:

```text
ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -L 13080:127.0.0.1:3080 tims-macbook-pro
```

The failure test observes the tab-facing state:

```json
{"status":"down","detail":"bind: Address already in use","retryInMs":1000}
```

The shell hides a server view unless this state is `up`; it renders the detail and a `Retry now` button in every other state.

## Real SSH and Electron attempts

```console
$ ssh -o BatchMode=yes -o ConnectTimeout=8 tims-macbook-pro 'zsh -lc "node --version"'
ssh: Could not resolve hostname tims-macbook-pro: nodename nor servname provided, or not known
```

The restricted runner could not resolve the host alias, so the requested peer tunnel mechanics could not be exercised from this process.

Electron 40.10.2 was available in the machine cache and was extracted to `/tmp`. The noninteractive down-state capture was attempted with:

```console
$ ELECTRON_ENABLE_LOGGING=1 DSH_MESH_SERVERS_FILE=/tmp/dsh-mesh-down-servers.json \
    DSH_MESH_DOWN_SMOKE_DIR=/tmp/dsh-mesh-down-proof \
    DSH_MESH_DOWN_SMOKE_DELAY_MS=1000 DSH_MESH_SMOKE_EXIT=1 \
    /tmp/dsh-mesh-electron-runtime/Electron.app/Contents/MacOS/Electron \
    --headless --disable-gpu --no-sandbox apps/desktop
exit=134
```

Launching via macOS LaunchServices also failed before app startup:

```console
$ open -n /tmp/dsh-mesh-electron-runtime/Electron.app --args /Users/tim/repos/dsh-mesh/apps/desktop ...
The application cannot be opened for an unexpected reason, error=Error Domain=NSOSStatusErrorDomain Code=-10827 "kLSNoExecutableErr: The executable is missing"
```

No screenshot was produced. Therefore the required proof that Electron launched and rendered the real dsh UI, and the screenshot proof of the tunnel-down tab, do **not** work in this verification environment. The scripted supervisor failure check above passes, but it is not presented as a substitute for the missing Electron end-to-end proof.

Package installation was also blocked because registry DNS is unavailable (`GET https://registry.npmjs.org/electron error (ENOTFOUND)`); no dependency lockfile was generated.

---

# Live verification (completed outside the build sandbox)

The build agent could not launch Electron, resolve the peer hostname, or reach a live server.
Those proofs were completed afterwards on the real machine, and doing so found two real bugs.

## Bug 1 — the app never opened (ESM startup deadlock)

Symptom: the Electron icon bounced in the Dock forever and no window ever appeared. No console
output at all, so the cause was found with a temporary file-based probe, which recorded:

```
--- start, awaiting ready
```

and nothing after it. `app.whenReady()` never resolved.

Cause: Electron dispatches `ready` only after the ESM main entry module finishes evaluating.
The entry used a **top-level** `await app.whenReady()`, so module evaluation could never
complete, the event could never fire, and the two waited on each other forever.

Fix: start from `app.whenReady().then(start)` so module evaluation completes first. This is a
property of ESM main entries specifically — the same code as CommonJS would have worked.

## Bug 2 — SVG tray icon (latent crash)

`nativeImage.createFromPath` cannot decode SVG on macOS; it returns an empty image, and `new
Tray(emptyImage)` throws. Replaced with real template PNGs generated at `assets/trayTemplate.png`
and `@2x`, plus an `isEmpty()` guard and a `try/catch` around `createTray()` — the tray is an
affordance, the window is the product, so a tray failure must never block startup.

This was masked by bug 1 and would have surfaced immediately after fixing it.

## Proof the app renders the real harness UI

With a live `dsh web` on 127.0.0.1:3080 and `servers.json` holding a local entry plus an
`ssh` entry for `tims-macbook-pro`:

```console
$ DSH_MESH_SERVERS_FILE=… DSH_MESH_SMOKE_DIR=… DSH_MESH_SMOKE_EXIT=1 electron .
SMOKE_HEALTHY http://127.0.0.1:3080/ DeepSeek Harness
```

`capturePage()` wrote a 123 KB PNG showing the genuine DeepSeek Harness interface inside the
shell: workspace sidebar with the `dsh-mesh` workspace, the composer, and the provider
onboarding modal (expected — no API key is configured on this machine). The window title
reported by Electron is `DeepSeek Harness`, served from the local harness, not a mock.

## Still not proven here

- The tunnel-down tab state is covered by the supervisor unit tests, not by a screenshot.
- The peer tab was configured but its screenshot was not captured in the same run.
