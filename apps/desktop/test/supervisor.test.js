import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import test from 'node:test'
import { sshArguments, ServerSupervisor } from '../src/supervisor.js'

const sshServer = { id: 'peer', label: 'Peer', kind: 'ssh', sshHost: 'tims-macbook-pro', localPort: 13080, remotePort: 3080 }

test('uses the brief-required ssh invocation', () => {
  assert.deepEqual(sshArguments(sshServer), ['-N', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '-L', '13080:127.0.0.1:3080', 'tims-macbook-pro'])
})

test('reports down with a retry delay when health check fails', async () => {
  const child = new EventEmitter()
  child.stderr = new EventEmitter()
  child.exitCode = null
  child.kill = () => { child.exitCode = 0 }
  const supervisor = new ServerSupervisor(sshServer, {
    spawn: () => child,
    fetch: async () => { throw new Error('connection refused') },
    pollMs: 10000,
    healthTimeoutMs: 50,
  })
  supervisor.start()
  const [state] = await once(supervisor, 'state')
  supervisor.stop()
  assert.equal(state.status, 'down')
  assert.match(state.detail, /connection refused/)
  assert.equal(state.retryInMs, 1000)
})

test('surfaces ssh exit detail instead of leaving a blank endpoint', async () => {
  const child = new EventEmitter()
  child.stderr = new EventEmitter()
  child.exitCode = null
  child.kill = () => { child.exitCode = 0 }
  const supervisor = new ServerSupervisor(sshServer, {
    spawn: () => child,
    fetch: () => new Promise(() => {}),
    healthTimeoutMs: 5000,
  })
  supervisor.start()
  child.stderr.emit('data', Buffer.from('bind: Address already in use'))
  const statePromise = once(supervisor, 'state')
  child.emit('exit', 255, null)
  const [state] = await statePromise
  supervisor.stop()
  assert.deepEqual(state, { status: 'down', detail: 'bind: Address already in use', retryInMs: 1000 })
})
