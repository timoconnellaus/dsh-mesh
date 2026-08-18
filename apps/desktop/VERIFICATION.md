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
