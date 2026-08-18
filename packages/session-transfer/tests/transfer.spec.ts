import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { prepareImportedSeed, SessionTransferError } from '../src/transfer.ts'
import type { SessionTransferBundle } from '../src/types.ts'

const header = {
  version: SESSION_FORMAT_VERSION,
  id: SessionId('source'),
  createdAt: 1,
  cwd: '/source',
}

const noAttachments = {
  readImage: async (): Promise<never> => { throw new Error('unexpected read') },
  saveImage: async (): Promise<never> => { throw new Error('unexpected save') },
}

function bundle(events: unknown[], formatVersion = SESSION_FORMAT_VERSION): SessionTransferBundle {
  return {
    formatVersion,
    sourceHeader: header,
    events: events as SessionTransferBundle['events'],
    attachments: [],
  }
}

describe('prepareImportedSeed', () => {
  it('expands packed chunk rows before event filtering', async () => {
    const imported = await prepareImportedSeed(bundle([{
      type: 'text-chunks',
      seq0: 0,
      time0: 10,
      data: { turn: 1, step: 1, index: 0, dt: [2, 3], texts: ['a', 'b', 'c'] },
    }]), noAttachments)

    assert.deepEqual(imported.events.map(event => ({
      type: event.type,
      seq: event.seq,
      time: event.time,
    })), [
      { type: 'assistant/chunk', seq: 0, time: 10 },
      { type: 'assistant/chunk', seq: 1, time: 12 },
      { type: 'assistant/chunk', seq: 2, time: 15 },
    ])
  })

  it('closes an interrupted source turn before creating the seed', async () => {
    const imported = await prepareImportedSeed(bundle([
      { type: 'turn/start', seq: 0, time: 10, data: { turn: 1 } },
    ]), noAttachments)

    assert.deepEqual(imported.events.map(event => [event.type, event.seq]), [
      ['turn/start', 0],
      ['turn/end', 1],
    ])
    assert.deepEqual(imported.events[1]?.data, { turn: 1, reason: { kind: 'interrupted' } })
  })

  it('strips foreign authority and preset state, then re-sequences retained events', async () => {
    const imported = await prepareImportedSeed(bundle([
      { type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } },
      { type: 'permission/preset', seq: 1, time: 2, data: { preset: 'danger-full-access' } },
      { type: 'sandbox/mode', seq: 2, time: 3, data: { mode: 'danger-full-access' } },
      { type: 'approval/policy', seq: 3, time: 4, data: { policy: 'never' } },
      { type: 'agent-preset/selected', seq: 4, time: 5, data: { presetId: 'foreign' } },
      { type: 'turn/end', seq: 5, time: 6, data: { turn: 1, reason: { kind: 'completed' } } },
      { type: 'future/telemetry', seq: 6, time: 7, data: {}, ignorable: true },
    ]), noAttachments)

    assert.deepEqual(imported.events.map(event => [event.type, event.seq]), [
      ['turn/start', 0],
      ['turn/end', 1],
    ])
  })

  it('refuses a transfer format mismatch before importing', async () => {
    await assert.rejects(
      prepareImportedSeed(bundle([], SESSION_FORMAT_VERSION + 1), noAttachments),
      SessionTransferError,
    )
  })

  it('refuses a required event type the local harness cannot interpret', async () => {
    await assert.rejects(prepareImportedSeed(bundle([
      { type: 'future/authority', seq: 0, time: 1, data: {} },
    ]), noAttachments), /unsupported required event/)
  })

  it('refuses a log reference whose target was removed by security filtering', async () => {
    await assert.rejects(prepareImportedSeed(bundle([
      { type: 'permission/preset', seq: 0, time: 1, data: { preset: 'foreign' } },
      {
        type: 'user/message',
        seq: 1,
        time: 2,
        data: { id: 'm1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] },
        surfaceOp: 'append',
        sourceEventSeqs: [0],
      },
    ]), noAttachments), /refers to missing event seq 0/)
  })

  it('refuses a missing attachment instead of leaving a dead content reference', async () => {
    const id = `sha256:${'a'.repeat(64)}`
    await assert.rejects(prepareImportedSeed(bundle([
      {
        type: 'user/message',
        seq: 0,
        time: 1,
        data: {
          id: 'm1',
          role: 'user',
          source: { kind: 'user' },
          content: [{
            type: 'image',
            attachmentId: id,
            mediaType: 'image/png',
            bytes: 1,
            width: 1,
            height: 1,
          }],
        },
        surfaceOp: 'append',
      },
    ]), noAttachments), /missing referenced attachment/)
  })

  it('re-saves a present attachment and preserves its content address', async () => {
    const id = `sha256:${'b'.repeat(64)}`
    const saved: ImageAttachmentRef = {
      attachmentId: id as ImageAttachmentRef['attachmentId'],
      mediaType: 'image/png',
      bytes: 1,
      width: 1,
      height: 1,
    }
    const source: SessionTransferBundle = {
      ...bundle([{
        type: 'user/message',
        seq: 0,
        time: 1,
        data: {
          id: 'm1',
          role: 'user',
          source: { kind: 'user' },
          content: [{ type: 'image', ...saved }],
        },
        surfaceOp: 'append',
      }]),
      attachments: [{ id, mediaType: 'image/png', base64: 'eA==' }],
    }

    const result = await prepareImportedSeed(source, {
      readImage: async () => { throw new Error('unexpected read') },
      saveImage: async input => {
        assert.equal(Buffer.from(input.data).toString(), 'x')
        return saved
      },
    })
    assert.equal(result.attachmentCount, 1)
  })
})
