import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

export const DEFAULT_SERVERS = [
  { id: 'local', label: 'This Mac', kind: 'local', url: 'http://127.0.0.1:3080' },
]

export function defaultConfigPath() {
  return join(homedir(), '.dsh-mesh', 'servers.json')
}

export async function loadServers(path = defaultConfigPath()) {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8'))
    if (!Array.isArray(parsed) || parsed.length === 0) throw new Error('configuration must be a non-empty array')
    const servers = parsed.map(validateServer)
    assertUnique(servers, (server) => server.id, 'server id')
    assertUnique(servers.filter((server) => server.kind === 'ssh'), (server) => server.localPort, 'SSH localPort')
    return servers
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, `${JSON.stringify(DEFAULT_SERVERS, null, 2)}\n`, { flag: 'wx' })
    return structuredClone(DEFAULT_SERVERS)
  }
}

function assertUnique(items, keyOf, label) {
  const seen = new Set()
  for (const item of items) {
    const key = keyOf(item)
    if (seen.has(key)) throw new Error(`duplicate ${label}: ${key}`)
    seen.add(key)
  }
}

function validateServer(server, index) {
  if (!server || typeof server !== 'object') throw new Error(`server ${index} must be an object`)
  const value = /** @type {Record<string, unknown>} */ (server)
  for (const key of ['id', 'label', 'kind']) {
    if (typeof value[key] !== 'string' || value[key] === '') throw new Error(`server ${index}.${key} must be a non-empty string`)
  }
  if (value.kind === 'local') {
    const url = parseLoopbackUrl(value.url, `server ${index}.url`)
    return { id: value.id, label: value.label, kind: 'local', url }
  }
  if (value.kind === 'ssh') {
    if (typeof value.sshHost !== 'string' || value.sshHost === '') throw new Error(`server ${index}.sshHost must be a non-empty string`)
    const localPort = parsePort(value.localPort, `server ${index}.localPort`)
    const remotePort = parsePort(value.remotePort, `server ${index}.remotePort`)
    return { id: value.id, label: value.label, kind: 'ssh', sshHost: value.sshHost, localPort, remotePort }
  }
  throw new Error(`server ${index}.kind must be "local" or "ssh"`)
}

function parseLoopbackUrl(value, field) {
  if (typeof value !== 'string') throw new Error(`${field} must be a URL`)
  const url = new URL(value)
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error(`${field} must be an HTTP loopback URL`)
  }
  return url.origin
}

function parsePort(value, field) {
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error(`${field} must be a valid port`)
  return value
}
