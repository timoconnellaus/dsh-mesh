# Service verification

Run on 2026-08-18 in `/Users/tim/repos/dsh-mesh`. All launchd attempts used distinct labels and ports and did not touch port 3080.

## Static and composed-profile checks

```console
$ bash -n service/install.sh service/uninstall.sh
$ plutil -lint service/com.dsh-mesh.web.plist.template
service/com.dsh-mesh.web.plist.template: OK
```

The shipped patch was copied into an isolated web profile and composed by the real dsh 0.1.0-rc.7 CLI:

```console
$ DSH_HOME=/tmp/dsh-mesh-service-web dsh --profile web --dump-config | \
    rg -n '^- id: (approval|directory-picker|directory-picker-browse|ui-directory-picker-browse|api-gateway)$' -A5
102:- id: approval
103-  name: '@deepseek-ai/dsh-user-approval'
104-  config:
105-    policy: never
391:- id: directory-picker
392-  name: '@deepseek-ai/dsh-host-directory-picker-auto'
393-  disabled: true
398:- id: api-gateway
399-  name: '@deepseek-ai/dsh-host-apiproxy'
400-  config:
401-    nativeOpen: false
499:- id: directory-picker-browse
500-  name: '@deepseek-ai/dsh-host-directory-picker-browse'
501:- id: ui-directory-picker-browse
502-  name: '@deepseek-ai/dsh-client-ui-directory-picker-browse'
```

This real composition check caught and led to correction of an earlier in-place picker-name override; the final patch uses the harness's disable-plus-insert composition.

## Isolated launchd install attempt

```console
$ ./service/install.sh \
    --label com.dsh-mesh.verify-final \
    --port 33082 \
    --dsh-home /tmp/dsh-mesh-service-final \
    --plist-dir /tmp/dsh-mesh-launchagents-final \
    --working-directory /tmp \
    --readiness-timeout 10
Bootstrap failed: 5: Input/output error
Try re-running the command as root for richer errors.
install_exit=5

$ launchctl list | rg 'com\.dsh-mesh\.verify-final' || echo '(no matching job)'
(no matching job)
```

The same result occurred in the non-GUI per-user domain:

```console
$ ./service/install.sh ... --label com.dsh-mesh.verify-user --port 33083 --domain user/501
Bootstrap failed: 5: Input/output error
Try re-running the command as root for richer errors.
```

The installer rollback removed the generated plist and installed profile patch after bootstrap failed:

```console
$ find /tmp/dsh-mesh-launchagents-final /tmp/dsh-mesh-service-final/profiles/web -maxdepth 1 -type f -print
# no output
```

## Uninstall attempt

```console
$ ./service/uninstall.sh \
    --label com.dsh-mesh.verify-final \
    --plist-dir /tmp/dsh-mesh-launchagents-final \
    --dsh-home /tmp/dsh-mesh-service-final
uninstalled: gui/501/com.dsh-mesh.verify-final
removed: /tmp/dsh-mesh-launchagents-final/com.dsh-mesh.verify-final.plist
logs were retained for diagnosis

$ launchctl list | rg 'com\.dsh-mesh\.verify-final' || echo '(no matching job)'
(no matching job)
```

The installer could not load a job in this restricted execution environment, so there is no successful `launchctl list` row or readiness poll to report. This required end-to-end proof **does not work here**. The failure path and rollback were exercised, and uninstall is idempotent, but those are not claimed as successful installation evidence.

## Scripted lifecycle check (not launchd evidence)

With only `launchctl` and `curl` replaced by deterministic test doubles, the complete installer/uninstaller control flow passed:

```console
$ PATH="/tmp/dsh-mesh-fake-bin:$PATH" ./service/install.sh --label com.dsh-mesh.script-test --port 33084 --dsh-home /tmp/dsh-mesh-script-test-home --plist-dir /tmp/dsh-mesh-script-test-plists --working-directory /tmp --readiness-timeout 2
installed: gui/501/com.dsh-mesh.script-test
plist: /tmp/dsh-mesh-script-test-plists/com.dsh-mesh.script-test.plist
profile patch: /tmp/dsh-mesh-script-test-home/profiles/web/cordis.patch.yml
logs: /tmp/dsh-mesh-script-test-home/logs/com.dsh-mesh.script-test.stdout.log and /tmp/dsh-mesh-script-test-home/logs/com.dsh-mesh.script-test.stderr.log
ready: {"type":"server-response","rpcId":"service-ready","result":{"ok":true,"value":{}}}

$ PATH="/tmp/dsh-mesh-fake-bin:$PATH" ./service/uninstall.sh --label com.dsh-mesh.script-test --plist-dir /tmp/dsh-mesh-script-test-plists --dsh-home /tmp/dsh-mesh-script-test-home
removed profile patch: /tmp/dsh-mesh-script-test-home/profiles/web/cordis.patch.yml
uninstalled: gui/501/com.dsh-mesh.script-test
removed: /tmp/dsh-mesh-script-test-plists/com.dsh-mesh.script-test.plist
logs were retained for diagnosis
lifecycle_checks=passed
```

This validates argument rendering, readiness parsing, installed-file cleanup, and the successful shell control path only. It is explicitly not a substitute for the failed real launchd proof above.
