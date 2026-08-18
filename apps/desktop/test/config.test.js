import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadServers } from '../src/config.js'

test('writes the sensible local default on first run', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-mesh-config-'))
  const path = join(directory, 'nested', 'servers.json')
  const servers = await loadServers(path)
  assert.deepEqual(servers, [{ id: 'local', label: 'This Mac', kind: 'local', url: 'http://127.0.0.1:3080' }])
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), servers)
})

test('rejects non-loopback local URLs', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-mesh-config-'))
  const path = join(directory, 'servers.json')
  await import('node:fs/promises').then(({ writeFile }) => writeFile(path, '[{"id":"bad","label":"Bad","kind":"local","url":"http://10.0.0.2:3080"}]'))
  await assert.rejects(loadServers(path), /loopback/)
})

test('rejects IDs and tunnel ports that would collide', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-mesh-config-'))
  const idPath = join(directory, 'ids.json')
  const portPath = join(directory, 'ports.json')
  const { writeFile } = await import('node:fs/promises')
  await writeFile(idPath, JSON.stringify([
    { id: 'same', label: 'One', kind: 'local', url: 'http://127.0.0.1:3080' },
    { id: 'same', label: 'Two', kind: 'local', url: 'http://127.0.0.1:3081' },
  ]))
  await writeFile(portPath, JSON.stringify([
    { id: 'one', label: 'One', kind: 'ssh', sshHost: 'one', localPort: 13080, remotePort: 3080 },
    { id: 'two', label: 'Two', kind: 'ssh', sshHost: 'two', localPort: 13080, remotePort: 3080 },
  ]))
  await assert.rejects(loadServers(idPath), /duplicate server id/)
  await assert.rejects(loadServers(portPath), /duplicate SSH localPort/)
})
