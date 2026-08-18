# Root integration notes

`apps/*` is already included by `pnpm-workspace.yaml`, and the existing recursive root scripts discover this package.

Once registry access is available, run a workspace install and commit the resulting root `pnpm-lock.yaml`. It could not be generated in this task because root files are out of scope and registry DNS returned `ENOTFOUND`.
