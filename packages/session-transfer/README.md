# `@timoconnellaus/dsh-session-transfer`

An out-of-tree DeepSeek Harness plugin that pulls a session from a peer Harness into a fresh local session. Transfers happen host-to-host over an SSH loopback tunnel; the browser never contacts a peer origin directly.

This package currently ships the Host RPC service and the browser Remote-mount stub. The transfer UI is intentionally a follow-up.

## What does not survive a transfer

**These references are broken after transfer. This is not a compatibility edge case:**

- **Spill locators do not survive.** They point into a per-process temporary directory on the source machine, and Harness exposes no retrieval API for that storage seam.
- **PTY/terminal ids do not survive.** Values such as `pty-1` come from a process-local counter. On the destination they can be dead or, worse, silently identify an unrelated live PTY.
- **Absolute paths in historical tool results do not survive.** They still name the source machine's filesystem. The imported session gets the destination cwd selected by the caller, but old result text is historical data and is not rewritten.

Do not represent an imported session as a byte-for-byte continuation of the source machine's runtime state. It is a new local session seeded with a sanitized transcript.

## Install

Build the package, then add its absolute path to each web profile that should export or import sessions:

```sh
pnpm --dir /Users/tim/repos/dsh-mesh/packages/session-transfer install
pnpm --dir /Users/tim/repos/dsh-mesh/packages/session-transfer build
dsh plugin --profile mesh add /Users/tim/repos/dsh-mesh/packages/session-transfer
dsh --profile mesh --port 3090
```

The package declares `dsh.bundle.patch`, so `dsh plugin add` mounts the Host service automatically. It also declares an immediate web client and exports `./client`, `./typert`, and `./remote`; Harness discovery serves and registers those artifacts without an in-tree allow-list.

All `@deepseek-ai/dsh-*` packages are pinned to `0.1.0-rc.7`. Do not replace them with the npm `latest` tag: that tag points at the incompatible `0.0.1-rc.1` line.

## Configure peers

Peers live in the plugin row's validated config and can be changed in the profile's `cordis.patch.yml`. A peer URL must be an unauthenticated loopback HTTP origin. Normally it is the local end of an SSH tunnel:

```yaml
- id: session-transfer
  config:
    peers:
      - name: tims-macbook-pro
        url: http://127.0.0.1:13080
    requestTimeoutMs: 30000
```

The profile patch replaces the row's entire `config` object, so keep both keys when overriding it. Create the tunnel separately, for example:

```sh
ssh -N \
  -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=15 \
  -o ServerAliveCountMax=3 \
  -L 13080:127.0.0.1:3080 \
  tims-macbook-pro
```

Only configured URLs are accepted by `listPeer` and `pull`; caller-supplied arbitrary URLs are rejected.

## RPC surface

The Typert namespace is `sessionTransfer`:

| Method | Purpose |
| --- | --- |
| `listSessions()` | List local session id, title, cwd, creation time, and event count for a peer. |
| `export(sessionId)` | Export one versioned log plus every referenced image attachment. |
| `peers()` | Return the configured peer list. |
| `listPeer(peerUrl)` | Proxy a configured peer's `listSessions` call from the Host. |
| `pull({ peerUrl, sessionId, cwd })` | Fetch, sanitize, and seed a new local session; returns its new id and import counts. |

Typert endpoints use `POST /api/sessionTransfer/<method>`. The payload is `{ "args": { ... } }` inside the normal Harness request envelope. For example:

```sh
curl -sS -X POST http://127.0.0.1:3090/api/sessionTransfer/listSessions \
  -H 'content-type: application/json' \
  -d '{
    "type":"client-request",
    "rpcId":"sessions-1",
    "method":"sessionTransfer/listSessions",
    "payload":{"args":{}}
  }'
```

A pull always creates a new `session-<uuid>` and always uses the absolute local `cwd` supplied in the request. It refuses incompatible session format versions, unsupported required event types, broken event references, missing attachments, and attachment hash mismatches.

## Import guarantees

The importer deliberately applies the Harness-safe pipeline in this order: expand packed rows; reject unknown required events; close an interrupted turn; remove foreign permission, sandbox, and approval state; remove the foreign agent preset selection; re-sequence from zero and remap references; re-save every referenced image; then create and attach the session under local model, preset, workspace, and policy defaults.

In particular, a permissive security preset from the source machine cannot become the imported session's authority.
