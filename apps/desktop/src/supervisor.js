import { EventEmitter } from 'node:events'
import { spawn as nodeSpawn } from 'node:child_process'

const HEALTH_BODY = JSON.stringify({
  type: 'client-request',
  rpcId: 'dsh-mesh-health',
  method: 'host.describe',
  payload: {},
})

export function serverUrl(server) {
  return server.kind === 'ssh' ? `http://127.0.0.1:${server.localPort}` : server.url
}

export function sshArguments(server) {
  return [
    '-N',
    '-o', 'ExitOnForwardFailure=yes',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
    '-L', `${server.localPort}:127.0.0.1:${server.remotePort}`,
    server.sshHost,
  ]
}

export class ServerSupervisor extends EventEmitter {
  #server
  #spawn
  #fetch
  #timer = null
  #process = null
  #stopped = true
  #failures = 0
  #healthFailures = 0
  #pollMs
  #healthTimeoutMs
  #generation = 0
  #healthAbort = null

  constructor(server, options = {}) {
    super()
    this.#server = server
    this.#spawn = options.spawn ?? nodeSpawn
    this.#fetch = options.fetch ?? globalThis.fetch
    this.#pollMs = options.pollMs ?? 2000
    this.#healthTimeoutMs = options.healthTimeoutMs ?? 1500
    this.state = { status: 'connecting', detail: 'Waiting for dsh…', retryInMs: 0 }
  }

  start() {
    if (!this.#stopped) return
    this.#stopped = false
    this.#setState('connecting', this.#server.kind === 'ssh' ? 'Starting SSH tunnel…' : 'Contacting dsh…')
    if (this.#server.kind === 'ssh') this.#startTunnel()
    this.#scheduleHealth(this.#server.kind === 'ssh' ? 750 : 0)
  }

  stop() {
    this.#stopped = true
    this.#generation += 1
    this.#healthAbort?.abort()
    this.#healthAbort = null
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    this.#terminateTunnel()
  }

  retryNow() {
    if (this.#stopped) return
    this.#generation += 1
    this.#healthAbort?.abort()
    this.#healthAbort = null
    this.#failures = 0
    this.#healthFailures = 0
    if (this.#timer) clearTimeout(this.#timer)
    if (this.#server.kind === 'ssh') {
      this.#terminateTunnel()
      this.#startTunnel()
    }
    this.#setState('connecting', 'Retrying now…')
    this.#scheduleHealth(this.#server.kind === 'ssh' ? 750 : 0)
  }

  async #checkHealth() {
    if (this.#stopped) return
    const generation = this.#generation
    const controller = new AbortController()
    this.#healthAbort = controller
    try {
      const response = await this.#fetch(`${serverUrl(this.#server)}/api/host.describe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: HEALTH_BODY,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(this.#healthTimeoutMs)]),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const envelope = await response.json()
      if (this.#stopped || generation !== this.#generation) return
      if (envelope?.type !== 'server-response' || envelope?.result?.ok !== true) throw new Error('invalid host.describe response')
      this.#failures = 0
      this.#healthFailures = 0
      this.#setState('up', 'Connected')
      this.#scheduleHealth(this.#pollMs)
    } catch (error) {
      if (this.#stopped || generation !== this.#generation) return
      this.#failures += 1
      this.#healthFailures += 1
      const retryInMs = Math.min(30000, 1000 * 2 ** Math.min(this.#failures - 1, 5))
      const detail = error instanceof Error ? error.message : String(error)
      this.#setState('down', detail, retryInMs)
      if (this.#server.kind === 'ssh' && (!this.#process || this.#healthFailures >= 3)) {
        this.#terminateTunnel()
        this.#scheduleTunnelRetry(retryInMs)
      } else {
        this.#scheduleHealth(retryInMs)
      }
    } finally {
      if (this.#healthAbort === controller) this.#healthAbort = null
    }
  }

  #startTunnel() {
    if (this.#stopped || this.#process) return
    this.#setState('connecting', 'Starting SSH tunnel…')
    const child = this.#spawn('ssh', sshArguments(this.#server), { stdio: ['ignore', 'ignore', 'pipe'] })
    this.#process = child
    let stderr = ''
    child.stderr?.on('data', (chunk) => { stderr = `${stderr}${chunk}`.slice(-500) })
    child.once('error', (error) => {
      if (this.#process !== child) return
      this.#process = null
      this.#tunnelFailed(error.message)
    })
    child.once('exit', (code, signal) => {
      if (this.#process !== child) return
      this.#process = null
      if (!this.#stopped) this.#tunnelFailed(stderr.trim() || `ssh exited (${signal ?? code ?? 'unknown'})`)
    })
  }

  #tunnelFailed(detail) {
    this.#generation += 1
    this.#healthAbort?.abort()
    this.#healthAbort = null
    this.#failures += 1
    const retryInMs = Math.min(30000, 1000 * 2 ** Math.min(this.#failures - 1, 5))
    this.#setState('down', detail, retryInMs)
    this.#scheduleTunnelRetry(retryInMs)
  }

  #scheduleTunnelRetry(retryInMs) {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = setTimeout(() => {
      this.#timer = null
      this.#startTunnel()
      this.#scheduleHealth(750)
    }, retryInMs)
  }

  #terminateTunnel() {
    const child = this.#process
    this.#process = null
    if (child && child.exitCode === null) child.kill('SIGTERM')
  }

  #scheduleHealth(delay) {
    if (this.#stopped) return
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = setTimeout(() => {
      this.#timer = null
      void this.#checkHealth()
    }, delay)
  }

  #setState(status, detail, retryInMs = 0) {
    this.state = { status, detail, retryInMs }
    this.emit('state', this.state)
  }
}
