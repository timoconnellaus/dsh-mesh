# Resident dsh service (macOS launchd)

The installer creates a per-user launchd agent running `dsh web --port <port>`. Both `RunAtLoad` and `KeepAlive` are enabled: KeepAlive is required because dsh exits on any unhandled rejection and does not restart itself.

```sh
./service/install.sh
./service/uninstall.sh
```

Defaults are label `com.dsh-mesh.web`, port `3080`, and `$DSH_HOME` of `~/.dsh`. Use `--help` for isolated test or multi-instance settings. The installer requires exactly dsh `0.1.0-rc.7`, copies the unattended patch to `$DSH_HOME/profiles/web/cordis.patch.yml`, validates the plist, loads the job, and polls `host.describe` until ready.

Logs are always findable at:

- `$DSH_HOME/logs/<label>.stdout.log`
- `$DSH_HOME/logs/<label>.stderr.log`

If a profile patch already exists, install backs it up before placing the resident-service patch. A small ownership marker prevents two labels from unsafely sharing one web profile; use a distinct `DSH_HOME` for a second service. Uninstall unloads the exact label, removes the plist and owned patch, restores the prior patch when present, and retains only logs for diagnosis. Pass matching `--dsh-home`/`--plist-dir` options when uninstalling a non-default instance. A failed reinstall restores the prior plist and reloads its job.
