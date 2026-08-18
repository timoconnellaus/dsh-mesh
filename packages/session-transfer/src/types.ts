/** One host reachable through a local SSH tunnel. */
export interface SessionTransferPeer {
  /** Stable human-readable name shown by clients. */
  readonly name: string
  /** Loopback HTTP origin of the peer Harness. */
  readonly url: string
}

/** Sidebar-sized projection of one transferable session. */
export interface TransferSessionSummary {
  readonly id: string
  readonly title: string | null
  readonly cwd: string | null
  readonly createdAt: number
  readonly eventCount: number
}

/** One content-addressed image carried beside the event log. */
export interface TransferAttachment {
  readonly id: string
  readonly mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
  readonly base64: string
}

/** Session header fields carried for provenance, never reused as local creation metadata. */
export interface TransferSourceHeader {
  readonly version: number
  readonly id: string
  readonly createdAt: number
  readonly cwd?: string
  readonly parentSession?: string
  readonly seedLength?: number
  readonly origin?: 'subagent'
  readonly delegationDepth?: number
  readonly agentPreset?: string
}

/** Lossless JSON value accepted by the session log and the Typert wire. */
export type TransferJsonValue =
  | null
  | boolean
  | number
  | string
  | TransferJsonValue[]
  | { readonly [key: string]: TransferJsonValue }

/** Lossless JSON session event; the importer validates it against the local event vocabulary. */
export interface TransferSessionEvent {
  readonly type: string
  readonly seq: number
  readonly time: number
  readonly data: TransferJsonValue
  readonly surfaceOp?: TransferJsonValue
  readonly sourceEventSeqs?: number[]
  readonly ignorable?: true
}

/** Packed durable row used for a run of text or reasoning deltas. */
export interface TransferTextChunkRow {
  readonly type: 'text-chunks' | 'reasoning-chunks'
  readonly seq0: number
  readonly time0: number
  readonly data: {
    readonly turn: number
    readonly step: number
    readonly index: number
    readonly dt: number[]
    readonly texts: string[]
  }
}

/** Packed durable row used for a run of tool-call argument deltas. */
export interface TransferToolCallChunkRow {
  readonly type: 'tool-call-chunks'
  readonly seq0: number
  readonly time0: number
  readonly data: {
    readonly turn: number
    readonly step: number
    readonly index: number
    readonly id: string
    readonly name?: string
    readonly dt: number[]
    readonly args: string[]
  }
}

/** One source log row, before packed chunk runs are expanded on import. */
export type TransferStorageRecord =
  | TransferSessionEvent
  | TransferTextChunkRow
  | TransferToolCallChunkRow

/** Serializable, versioned source material for one import. */
export interface SessionTransferBundle {
  readonly formatVersion: number
  readonly sourceHeader: TransferSourceHeader
  readonly events: TransferStorageRecord[]
  readonly attachments: TransferAttachment[]
}

/** Request to import a peer session into a caller-selected local directory. */
export interface PullSessionRequest {
  readonly peerUrl: string
  readonly sessionId: string
  readonly cwd: string
}

/** Identity and import counts of a newly created local session. */
export interface PullSessionResult {
  readonly sessionId: string
  readonly importedEventCount: number
  readonly importedAttachmentCount: number
}
