import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-agent-presets'
import type {} from '@deepseek-ai/dsh-attachment'
import {
  SESSION_FORMAT_VERSION,
  SessionId,
  type SessionEvent,
  type SessionHeader,
  type SessionId as SessionIdType,
} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import { foldSessionTitle } from '@deepseek-ai/dsh-session-title'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-workspace'
import z from '@deepseek-ai/schemastery'
import type {} from 'zod'
import {
  exportAttachments,
  prepareImportedSeed,
  SessionTransferError,
} from './transfer.ts'
import type {
  PullSessionRequest,
  PullSessionResult,
  SessionTransferBundle,
  SessionTransferPeer,
  TransferSessionEvent,
  TransferSessionSummary,
} from './types.ts'

export type * from './types.ts'
export { SessionTransferError } from './transfer.ts'

/** Plugin configuration, overridden per profile in `cordis.patch.yml`. */
export interface Config {
  /** Hosts reachable through local SSH tunnels. */
  peers?: SessionTransferPeer[]
  /** Deadline for one host-to-host RPC. */
  requestTimeoutMs?: number
}

interface ResolvedConfig {
  readonly peers: readonly SessionTransferPeer[]
  readonly requestTimeoutMs: number
}

interface ReadState {
  readonly header: SessionHeader
  readonly events: readonly SessionEvent[]
}

interface RpcEnvelope {
  readonly type: 'server-response'
  readonly rpcId: string
  readonly result: { readonly ok: true; readonly value: unknown }
    | { readonly ok: false; readonly error: { readonly message?: unknown } }
}

/** Host Remote service for listing, exporting, and pulling sessions. */
export class SessionTransferService extends TypertRemoteService {
  static inject = [
    'agentDefaultModel',
    'agentPresets',
    'agents',
    'attachments',
    'sessionPersistence',
    'sessions',
    'workspaceRegistry',
  ]

  static Config: z<Config> = z.object({
    peers: z.array(z.object({
      name: z.string().required(),
      url: z.string().required(),
    })).default([]),
    requestTimeoutMs: z.natural().min(1).default(30_000),
  })

  private readonly config: ResolvedConfig
  private readonly peersByUrl: ReadonlyMap<string, SessionTransferPeer>

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'sessionTransfer')
    const peers = (config.peers ?? []).map(peer => ({
      name: requireNonEmpty(peer.name, 'peer name'),
      url: normalizePeerUrl(peer.url),
    }))
    const peersByUrl = new Map<string, SessionTransferPeer>()
    const peerNames = new Set<string>()
    for (const peer of peers) {
      if (peerNames.has(peer.name)) throw new SessionTransferError(`duplicate peer name ${JSON.stringify(peer.name)}`)
      if (peersByUrl.has(peer.url)) throw new SessionTransferError(`duplicate peer URL ${JSON.stringify(peer.url)}`)
      peerNames.add(peer.name)
      peersByUrl.set(peer.url, peer)
    }
    this.config = {
      peers,
      requestTimeoutMs: config.requestTimeoutMs ?? 30_000,
    }
    this.peersByUrl = peersByUrl
  }

  /** @returns local sessions available to a peer, newest first. */
  @Remote('listSessions')
  async listSessions(): Promise<TransferSessionSummary[]> {
    const headers = new Map<SessionIdType, SessionHeader>()
    for (const header of await this.ctx.sessionPersistence.list()) headers.set(header.id, header)
    for (const session of this.ctx.sessions.list()) headers.set(session.id, session.header)

    const items = await Promise.all([...headers.values()].map(async (header) => {
      const state = await this.readState(header.id)
      return {
        id: header.id,
        title: foldSessionTitle(state.events)?.title ?? null,
        cwd: header.cwd ?? null,
        createdAt: header.createdAt,
        eventCount: state.events.length,
      } satisfies TransferSessionSummary
    }))
    return items.sort((left, right) => right.createdAt - left.createdAt || String(left.id).localeCompare(String(right.id)))
  }

  /**
   * Export one exact local session and every image referenced by its current log.
   * @param sessionId - source session identity.
   * @returns versioned transfer material.
   */
  @Remote('export')
  async export(sessionId: string): Promise<SessionTransferBundle> {
    const state = await this.readState(SessionId(sessionId))
    const events = structuredClone(state.events) as unknown as TransferSessionEvent[]
    return {
      formatVersion: SESSION_FORMAT_VERSION,
      sourceHeader: structuredClone(state.header),
      events,
      attachments: await exportAttachments(state.events, this.ctx.attachments),
    }
  }

  /** @returns detached configured peers in profile order. */
  @Remote('peers')
  peers(): SessionTransferPeer[] {
    return this.config.peers.map(peer => ({ ...peer }))
  }

  /**
   * List sessions on one configured peer through its loopback tunnel.
   * @param peerUrl - configured peer origin.
   * @returns peer session summaries.
   */
  @Remote('listPeer')
  async listPeer(peerUrl: string): Promise<TransferSessionSummary[]> {
    const peer = this.requirePeer(peerUrl)
    return await this.callPeer<TransferSessionSummary[]>(peer, 'listSessions', {})
  }

  /**
   * Pull one peer session into a new local identity and caller-selected cwd.
   * @param request - configured peer, source id, and existing local directory.
   * @returns the new local identity and imported counts.
   */
  @Remote('pull')
  async pull(request: PullSessionRequest): Promise<PullSessionResult> {
    if (!isAbsolute(request.cwd)) {
      throw new SessionTransferError(`import cwd must be absolute, got ${JSON.stringify(request.cwd)}`)
    }
    const peer = this.requirePeer(request.peerUrl)
    const bundle = await this.callPeer<SessionTransferBundle>(peer, 'export', { sessionId: request.sessionId })
    const imported = await prepareImportedSeed(bundle, this.ctx.attachments)

    // 8. Create under local defaults, then publish it in the local cwd's Workspace.
    const workspace = await this.ctx.workspaceRegistry.create(request.cwd)
    const preset = await this.ctx.agentPresets.resolve()
    const selection = this.ctx.agentDefaultModel.currentSelection()
    const sessionId = SessionId(`session-${randomUUID()}`)
    await this.ctx.agents.create({
      sessionId,
      seed: imported.events,
      meta: {
        cwd: workspace.path,
        seedLength: imported.events.length,
        agentPreset: preset.id,
      },
      agentOptions: { provider: selection.provider, model: selection.model },
      setup: async agentCtx => {
        await this.ctx.agentPresets.mount(agentCtx, preset.id)
      },
    })
    await workspace.attachSession(sessionId)
    return {
      sessionId,
      importedEventCount: imported.events.length,
      importedAttachmentCount: imported.attachmentCount,
    }
  }

  private async readState(sessionId: SessionIdType): Promise<ReadState> {
    const live = this.ctx.sessions.get(sessionId)
    if (live !== undefined) return { header: live.header, events: live.events }
    const stored = await this.ctx.sessionPersistence.inspect(sessionId)
    return { header: stored.meta, events: stored.events }
  }

  private requirePeer(input: string): SessionTransferPeer {
    const normalized = normalizePeerUrl(input)
    const peer = this.peersByUrl.get(normalized)
    if (peer === undefined) {
      throw new SessionTransferError(`peer ${JSON.stringify(normalized)} is not configured`)
    }
    return peer
  }

  private async callPeer<T>(
    peer: SessionTransferPeer,
    method: 'listSessions' | 'export',
    args: Readonly<Record<string, unknown>>,
  ): Promise<T> {
    const rpcId = `session-transfer-${randomUUID()}`
    const response = await fetch(new URL(`/api/sessionTransfer/${method}`, `${peer.url}/`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'client-request',
        rpcId,
        method: `sessionTransfer/${method}`,
        payload: { args },
      }),
      signal: AbortSignal.timeout(this.config.requestTimeoutMs),
    })
    if (!response.ok) {
      throw new SessionTransferError(`peer ${JSON.stringify(peer.name)} returned HTTP ${String(response.status)}`)
    }
    const envelope = await response.json() as RpcEnvelope
    if (envelope.type !== 'server-response' || envelope.rpcId !== rpcId || typeof envelope.result?.ok !== 'boolean') {
      throw new SessionTransferError(`peer ${JSON.stringify(peer.name)} returned an invalid RPC envelope`)
    }
    if (!envelope.result.ok) {
      const message = typeof envelope.result.error.message === 'string'
        ? envelope.result.error.message
        : 'unknown peer RPC error'
      throw new SessionTransferError(`peer ${JSON.stringify(peer.name)} refused ${method}: ${message}`)
    }
    return envelope.result.value as T
  }
}

function normalizePeerUrl(input: string): string {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new SessionTransferError(`peer URL is invalid: ${JSON.stringify(input)}`)
  }
  if (url.protocol !== 'http:'
    || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.username !== ''
    || url.password !== ''
    || url.search !== ''
    || url.hash !== ''
    || (url.pathname !== '' && url.pathname !== '/')) {
    throw new SessionTransferError(`peer URL must be an unauthenticated loopback HTTP origin: ${JSON.stringify(input)}`)
  }
  return url.origin
}

function requireNonEmpty(value: string, label: string): string {
  const normalized = value.trim()
  if (normalized.length === 0) throw new SessionTransferError(`${label} must not be empty`)
  return normalized
}

export default SessionTransferService
