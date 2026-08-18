/** Browser stub that mounts this package's generated Remote contribution. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import remote from '@timoconnellaus/dsh-session-transfer/remote'

/** Required Client service: the generated Remote contribution mount. */
export const inject = ['remote']

/**
 * Make `ctx.remote.sessionTransfer` available to the follow-up UI package body.
 * @param ctx - browser Cordis root.
 * @returns disposer for the generated contribution.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  return await ctx.remote.$mount(remote)
}
