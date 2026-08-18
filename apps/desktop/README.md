# dsh mesh desktop

A deliberately thin Electron shell around the web UI served by each `dsh web` instance. It does not contain or start dsh.

On first run it writes `~/.dsh-mesh/servers.json` with the local server at `http://127.0.0.1:3080`. Add peers using this shape:

```json
[
  { "id": "local", "label": "This Mac", "kind": "local", "url": "http://127.0.0.1:3080" },
  { "id": "peer", "label": "Peer Mac", "kind": "ssh", "sshHost": "tims-macbook-pro", "remotePort": 3080, "localPort": 13080 }
]
```

Each server gets a lazy `WebContentsView`. SSH entries are reached only through `ssh -L`; the shell polls `host.describe`, hides unhealthy views behind an explicit state panel, and retries with exponential backoff. Closing the window hides it; use the tray menu to show or quit.

```sh
pnpm --dir apps/desktop install
pnpm --dir apps/desktop test
pnpm --dir apps/desktop start
```

For noninteractive smoke capture, the equivalent command-line switches are `--mesh-servers-file`, `--mesh-smoke-dir`, `--mesh-down-smoke-dir`, `--mesh-down-smoke-delay-ms`, `--mesh-active-server`, and `--mesh-smoke-exit`.
