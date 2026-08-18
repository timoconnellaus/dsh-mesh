# dsh-mesh

Run [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) as a resident service
on several machines, reach them all from one desktop app, and move sessions between them.

Three pieces, none of which fork or patch the harness:

| | |
|---|---|
| `packages/session-transfer` | An out-of-tree dsh plugin that moves a session from one machine's harness into another's. |
| `apps/desktop` | An Electron shell: one tab per harness, an SSH tunnel supervisor, a tray icon. |
| `service/` | A launchd job so `dsh web` runs resident, with the profile patches an unattended instance needs. |

Everything here composes through documented extension points — a plugin, a profile patch layer,
and an app that speaks the harness's own HTTP API. Nothing in the harness is modified.

## Why SSH tunnels rather than exposing dsh

dsh binds loopback only, and that is deliberate: its `session.prompt` is remote-code-execution
grade and **there is no authentication layer of any kind**. The bind host is a hard const union
of `127.0.0.1` and `0.0.0.0`, and the CLI additionally rejects `0.0.0.0` outright.

So each remote machine is reached with a local forward:

```sh
ssh -N -L 3081:127.0.0.1:3080 other-machine
```

This is not just about safety. The harness's browser client decides what it may do from
`location.hostname`. Through a tunnel the page is `http://127.0.0.1:3081`, so it reads as
loopback and the whole settings/credentials/preset plane keeps working — against the **remote**
machine's configuration, which is what you want. Serving the same UI on a non-loopback origin
instead loses 15 privileged methods to hard 403s, and three settings surfaces render the raw
transport error as user-facing copy.

The desktop app manages these tunnels for you.

## Why sessions are re-seeded rather than copied

A dsh session is pinned to an absolute `cwd`. It is in the immutable header, in the on-disk
directory name, in the logged system prompt, and in the sandbox root, and reopening compares it
with `!==` and throws. Copying session files to another machine does not work, and syncing a
session root between two machines corrupts it — the log has no cross-process writer lock, and a
single misplaced session directory makes the whole root unreadable.

So a transfer does not move files. It reads the source session's events over the API and creates
a **new local session seeded with that transcript** and *your* local `cwd`, using the same
public primitive `session.fork` uses. You get a new session id, a working local workspace, and
the full history.

The import deliberately drops the source machine's `permission/preset`, `sandbox/mode`, and
`approval/policy` events. Those otherwise ride along and win, which would let a permissive
remote posture silently follow a session onto your machine.

**What does not survive a transfer**, honestly: spill file references (they point into a
per-process temp dir on the source machine), terminal ids (a `pty-1` reference can alias a
different live local PTY), and absolute paths inside historical tool results, which still name
the source machine's filesystem.

## Setup, per machine

```sh
npm i -g @deepseek-ai/dsh@0.1.0-rc.7

# Build and install the transfer plugin
pnpm install && pnpm --filter @timoconnellaus/dsh-session-transfer build
cd packages/session-transfer && npm pack
dsh plugin --profile web add -w ./timoconnellaus-dsh-session-transfer-0.1.0.tgz

# Run dsh as a resident service
./service/install.sh --port 3080
```

Install the plugin from a **packed tarball**, not a source path: a path install creates a pnpm
`link:` whose dependencies resolve out of the source tree, and the harness refuses to boot
without them. On pnpm 9 the `-w` flag is required, because the dsh profile directory contains a
`pnpm-workspace.yaml`; `dsh plugin` forwards arguments to pnpm verbatim.

To keep machine-local configuration (such as your peer list) alongside the service rows:

```sh
./service/install.sh --port 3080 --extra-patch ~/.dsh-mesh/local.patch.yml
```

Installing the service replaces the profile's entire patch layer, so anything you want to keep
has to go through `--extra-patch`.

### What the service patch changes, and why

- **`approval: never`, via a declared `unattended` preset.** An approval request with nobody
  attached parks the turn forever — there is no timeout anywhere in the approval path. Denying
  deterministically lets the turn continue. The preset pairs this with `workspace-write`, so
  writes stay confined; `danger-full-access` would quiet approvals only by removing the sandbox.
- **`directory-picker-browse`.** The auto picker resolves once at boot from the bind address; a
  launchd-started server would choose native dialogs and pop them on a console nobody is at.
- **`nativeOpen: false`.** So "open file" cannot fire on the wrong machine's desktop.

`KeepAlive` is required rather than cosmetic: an `unhandledRejection` anywhere in the harness is
unconditionally fatal, and it has no internal restart logic.

## Desktop app

```sh
pnpm --filter @dsh-mesh/desktop start
```

Servers are configured in `~/.dsh-mesh/servers.json`:

```json
[
  { "id": "local", "label": "This Mac", "kind": "local", "url": "http://127.0.0.1:3080" },
  { "id": "peer",  "label": "MacBook Pro", "kind": "ssh",
    "sshHost": "other-machine", "remotePort": 3080, "localPort": 13080 }
]
```

Each tab is a `WebContentsView` loading that server's own web UI, so the harness UI is never
reimplemented here and each tab is automatically version-matched to its own machine. For `ssh`
entries the app supervises the tunnel, health-checks with `host.describe`, restarts with
backoff, and shows the tab's state rather than a blank page.

Note that `host.describe` does not report a hostname — two machines return identical-looking
payloads — so tab labels come from your config, not from the server.

## Transferring a session

```sh
curl -s -X POST http://127.0.0.1:3080/api/sessionTransfer/pull \
  -H 'content-type: application/json' \
  -d '{"type":"client-request","rpcId":"1","method":"sessionTransfer/pull",
       "payload":{"args":{"request":{
         "peerUrl":"http://127.0.0.1:3081",
         "sessionId":"session-…",
         "cwd":"/local/path/for/this/session"}}}}'
```

RPC surface: `sessionTransfer/` `peers`, `listSessions`, `export`, `listPeer`, `pull`.

## Verification

Each component carries a `VERIFICATION.md` with real commands and unedited output, and each
states plainly what was **not** proven. Summary of what is proven on two real machines:

- Out-of-tree Typert RPC endpoints answer live, added with zero harness modification.
- A 26-event session transferred between two machines over an SSH tunnel: new session id, local
  cwd, transcript intact, the three foreign authority events stripped, local defaults applied.
- The Electron shell renders the genuine harness UI from a live server.
- launchd install, readiness, KeepAlive restart after `kill -9`, and clean uninstall.

Not proven, and stated as such: no attachment has actually crossed (no image in the fixture),
and packed chunk-row decoding is covered only synthetically, because producing those needs a
working model and no API key was available.

## License

MIT
