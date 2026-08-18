import type { ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import {
  decodeStorageRecord,
  interruptedTurnClosers,
  KNOWN_SESSION_EVENT_TYPES,
  SESSION_FORMAT_VERSION,
  type SessionEvent,
} from '@deepseek-ai/dsh-session'
import type { SessionTransferBundle, TransferAttachment } from './types.ts'

const FOREIGN_MACHINE_EVENTS = new Set([
  'permission/preset',
  'sandbox/mode',
  'approval/policy',
])

const IMAGE_MEDIA_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
])

/** Error raised when a transfer cannot preserve a required reference or format invariant. */
export class SessionTransferError extends Error {
  override readonly name = 'SessionTransferError'
}

/** Minimal attachment-store operations used by the transfer pipeline. */
export interface TransferAttachmentStore {
  readImage(ref: ImageAttachmentRef): Promise<{ ref: ImageAttachmentRef; data: Uint8Array }>
  saveImage(input: { data: Uint8Array; mediaType: ImageMediaType }): Promise<ImageAttachmentRef>
}

/** Validate the transfer format before interpreting any event or attachment data. */
export function assertCompatibleBundle(bundle: SessionTransferBundle): void {
  if (bundle.formatVersion !== SESSION_FORMAT_VERSION) {
    throw new SessionTransferError(
      `session transfer format v${String(bundle.formatVersion)} is incompatible with local session format v${String(SESSION_FORMAT_VERSION)}`,
    )
  }
  if (bundle.sourceHeader.version !== SESSION_FORMAT_VERSION) {
    throw new SessionTransferError(
      `source session format v${String(bundle.sourceHeader.version)} is incompatible with local session format v${String(SESSION_FORMAT_VERSION)}`,
    )
  }
}

/**
 * Apply the ordered import pipeline through attachment re-save.
 * @param bundle - untrusted peer bundle already decoded from JSON.
 * @param attachments - importing machine's attachment store.
 * @returns sanitized, locally valid seed and the number of restored images.
 */
export async function prepareImportedSeed(
  bundle: SessionTransferBundle,
  attachments: TransferAttachmentStore,
): Promise<{ events: SessionEvent[]; attachmentCount: number }> {
  assertCompatibleBundle(bundle)

  // 1. Packed chunk rows expand before event vocabulary is inspected.
  const expanded = bundle.events.flatMap(record => decodeStorageRecord(record))

  // 2. Required unknown events make the whole transfer unsafe to interpret.
  const known: SessionEvent[] = []
  for (const event of expanded) {
    assertEventEnvelope(event)
    if (KNOWN_SESSION_EVENT_TYPES.has(event.type)) {
      known.push(event)
      continue
    }
    if (event.ignorable === true) continue
    throw new SessionTransferError(`source session contains unsupported required event type ${JSON.stringify(event.type)}`)
  }

  // 3. Balance a source process that crashed during its final turn.
  const balanced = [...known, ...interruptedTurnClosers(known)]

  // 4. Foreign permission, sandbox, and approval state must never cross hosts.
  const localAuthority = balanced.filter(event => !FOREIGN_MACHINE_EVENTS.has(event.type))

  // 5. A foreign preset id is not meaningful on this host; setup composes the local default.
  const localComposition = localAuthority.filter(event => event.type !== 'agent-preset/selected')

  // 6. Re-sequence the filtered log and every session-event reference it owns.
  const events = resequence(localComposition)

  // 7. Every referenced image must be present and must retain its content address locally.
  const referenced = collectImageRefs(events)
  const transferred = indexAttachments(bundle.attachments)
  for (const [id, ref] of referenced) {
    const attachment = transferred.get(id)
    if (attachment === undefined) {
      throw new SessionTransferError(`transfer bundle is missing referenced attachment ${JSON.stringify(id)}`)
    }
    if (attachment.mediaType !== ref.mediaType) {
      throw new SessionTransferError(`attachment ${JSON.stringify(id)} has conflicting media types`)
    }
    const saved = await attachments.saveImage({
      data: Buffer.from(attachment.base64, 'base64'),
      mediaType: attachment.mediaType,
    })
    if (saved.attachmentId !== id) {
      throw new SessionTransferError(
        `attachment ${JSON.stringify(id)} re-saved as ${JSON.stringify(saved.attachmentId)}; refusing a broken log reference`,
      )
    }
  }

  return { events, attachmentCount: referenced.size }
}

/** Read every image referenced by a log, failing if the source store cannot resolve one. */
export async function exportAttachments(
  events: readonly SessionEvent[],
  attachments: TransferAttachmentStore,
): Promise<TransferAttachment[]> {
  const refs = collectImageRefs(events)
  const exported: TransferAttachment[] = []
  for (const [id, ref] of refs) {
    let stored: Awaited<ReturnType<TransferAttachmentStore['readImage']>>
    try {
      stored = await attachments.readImage(ref)
    } catch (error) {
      throw new SessionTransferError(`source attachment ${JSON.stringify(id)} cannot be read: ${String(error)}`)
    }
    if (stored.ref.attachmentId !== id) {
      throw new SessionTransferError(`source attachment lookup for ${JSON.stringify(id)} returned a different id`)
    }
    exported.push({
      id,
      mediaType: stored.ref.mediaType,
      base64: Buffer.from(stored.data).toString('base64'),
    })
  }
  return exported
}

function assertEventEnvelope(event: SessionEvent): void {
  const value: unknown = event
  if (!isRecord(value)
    || typeof value.type !== 'string'
    || !Number.isSafeInteger(value.seq)
    || !Number.isSafeInteger(value.time)
    || !Object.hasOwn(value, 'data')) {
    throw new SessionTransferError('source session contains a malformed event envelope')
  }
}

function resequence(events: readonly SessionEvent[]): SessionEvent[] {
  const seqMap = new Map<number, number>()
  events.forEach((event, index) => {
    if (seqMap.has(event.seq)) {
      throw new SessionTransferError(`source session repeats event seq ${String(event.seq)}`)
    }
    seqMap.set(event.seq, index)
  })

  return events.map((event, seq) => {
    const copy = structuredClone(event) as SessionEvent & Record<string, unknown>
    copy.seq = seq
    if (Array.isArray(copy.sourceEventSeqs)) {
      copy.sourceEventSeqs = copy.sourceEventSeqs.map(source => remapSeq(seqMap, source, event.type))
    }
    if (isRecord(copy.surfaceOp) && copy.surfaceOp.op === 'replace') {
      copy.surfaceOp.start = remapSeq(seqMap, copy.surfaceOp.start, event.type)
      copy.surfaceOp.end = remapSeq(seqMap, copy.surfaceOp.end, event.type)
    }
    remapEventData(copy, seqMap)
    return copy
  })
}

function remapEventData(event: SessionEvent & Record<string, unknown>, seqMap: ReadonlyMap<number, number>): void {
  const type: string = event.type
  const data: unknown = event.data
  if (!isRecord(data)) return
  if (type === 'session/title' && Array.isArray(data.messageSeqs)) {
    data.messageSeqs = data.messageSeqs.map(value => remapSeq(seqMap, value, type))
  }
  if ((type === 'compaction/summary' || type === 'compaction/prune')
    && Array.isArray(data.shadowedSeqs)
    && isRecord(data.shadowedRange)) {
    data.shadowedSeqs = data.shadowedSeqs.map(value => remapSeq(seqMap, value, type))
    data.shadowedRange.start = remapSeq(seqMap, data.shadowedRange.start, type)
    data.shadowedRange.end = remapSeq(seqMap, data.shadowedRange.end, type)
  }
  if (type === 'command/done' && data.sourceEventSeq !== undefined) {
    data.sourceEventSeq = remapSeq(seqMap, data.sourceEventSeq, type)
  }
}

function remapSeq(seqMap: ReadonlyMap<number, number>, value: unknown, owner: string): number {
  if (!Number.isSafeInteger(value)) {
    throw new SessionTransferError(`event ${JSON.stringify(owner)} contains a malformed seq reference`)
  }
  const remapped = seqMap.get(value as number)
  if (remapped === undefined) {
    throw new SessionTransferError(
      `event ${JSON.stringify(owner)} refers to missing event seq ${String(value)} after import filtering`,
    )
  }
  return remapped
}

function collectImageRefs(events: readonly SessionEvent[]): Map<string, ImageAttachmentRef> {
  const refs = new Map<string, ImageAttachmentRef>()
  const pending: unknown[] = events.map(event => event.data)
  const seen = new Set<object>()
  while (pending.length > 0) {
    const value = pending.pop()
    if (Array.isArray(value)) {
      if (seen.has(value)) continue
      seen.add(value)
      pending.push(...value)
      continue
    }
    if (!isRecord(value)) continue
    if (seen.has(value)) continue
    seen.add(value)
    if (isImageRef(value)) {
      const prior = refs.get(value.attachmentId)
      if (prior !== undefined && !sameImageRef(prior, value)) {
        throw new SessionTransferError(`attachment ${JSON.stringify(value.attachmentId)} has conflicting references`)
      }
      refs.set(value.attachmentId, value)
    }
    pending.push(...Object.values(value))
  }
  return refs
}

function indexAttachments(attachments: readonly TransferAttachment[]): Map<string, TransferAttachment> {
  const indexed = new Map<string, TransferAttachment>()
  for (const attachment of attachments) {
    if (indexed.has(attachment.id)) {
      throw new SessionTransferError(`transfer bundle repeats attachment ${JSON.stringify(attachment.id)}`)
    }
    if (!/^sha256:[a-f0-9]{64}$/u.test(attachment.id)
      || !IMAGE_MEDIA_TYPES.has(attachment.mediaType)
      || !isCanonicalBase64(attachment.base64)) {
      throw new SessionTransferError(`transfer bundle contains malformed attachment ${JSON.stringify(attachment.id)}`)
    }
    indexed.set(attachment.id, attachment)
  }
  return indexed
}

function isCanonicalBase64(value: string): boolean {
  if (value.length === 0 || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(value)) return false
  return Buffer.from(value, 'base64').toString('base64') === value
}

function isImageRef(value: Record<string, unknown>): value is Record<string, unknown> & ImageAttachmentRef {
  return typeof value.attachmentId === 'string'
    && /^sha256:[a-f0-9]{64}$/u.test(value.attachmentId)
    && typeof value.mediaType === 'string'
    && IMAGE_MEDIA_TYPES.has(value.mediaType)
    && Number.isSafeInteger(value.bytes)
    && Number.isSafeInteger(value.width)
    && Number.isSafeInteger(value.height)
}

function sameImageRef(left: ImageAttachmentRef, right: ImageAttachmentRef): boolean {
  return left.attachmentId === right.attachmentId
    && left.mediaType === right.mediaType
    && left.bytes === right.bytes
    && left.width === right.width
    && left.height === right.height
    && left.name === right.name
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
