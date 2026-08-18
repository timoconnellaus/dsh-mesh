import { app, BrowserWindow, ipcMain, Menu, nativeImage, Tray, WebContentsView } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadServers } from './config.js'
import { serverUrl, ServerSupervisor } from './supervisor.js'

const sourceDir = dirname(fileURLToPath(import.meta.url))
const tabBarHeight = 52
let window
let tray
let quitting = false
let servers = []
let activeId
const states = new Map()
const supervisors = new Map()
const views = new Map()
const loaded = new Set()

function runtimeOption(switchName, environmentName, fallback) {
  return app.commandLine.getSwitchValue(switchName) || process.env[environmentName] || fallback
}

function publicModel() {
  return {
    servers: servers.map(({ id, label, kind }) => ({ id, label, kind })),
    activeId,
    states: Object.fromEntries(states),
  }
}

function publish() {
  if (window && !window.isDestroyed()) window.webContents.send('mesh:state', publicModel())
}

function layoutViews() {
  if (!window) return
  const [width, height] = window.getContentSize()
  for (const view of views.values()) view.setBounds({ x: 0, y: tabBarHeight, width, height: Math.max(0, height - tabBarHeight) })
}

function updateViewVisibility() {
  for (const [id, view] of views) {
    view.setVisible(id === activeId && states.get(id)?.status === 'up')
  }
}

function createView(server) {
  const view = new WebContentsView({
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: `persist:dsh-mesh-${server.id}`,
    },
  })
  view.setBackgroundColor('#0b0d12')
  view.setVisible(false)
  const allowedOrigin = new URL(serverUrl(server)).origin
  view.webContents.setWindowOpenHandler(({ url }) => {
    if (new URL(url).origin === allowedOrigin) return { action: 'allow' }
    return { action: 'deny' }
  })
  view.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== allowedOrigin) event.preventDefault()
  })
  view.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (isMainFrame) console.error(`[${server.id}] load failed ${code}: ${description} (${url})`)
  })
  window.contentView.addChildView(view)
  views.set(server.id, view)
  layoutViews()
  return view
}

async function loadActiveView() {
  const server = servers.find((candidate) => candidate.id === activeId)
  if (!server || states.get(server.id)?.status !== 'up') return
  const view = views.get(server.id) ?? createView(server)
  if (!loaded.has(server.id)) {
    loaded.add(server.id)
    try {
      await view.webContents.loadURL(serverUrl(server))
      await maybeRecordHealthySmoke(server, view)
    } catch (error) {
      loaded.delete(server.id)
      const detail = error instanceof Error ? error.message : String(error)
      states.set(server.id, { status: 'down', detail: `Web UI failed to load: ${detail}`, retryInMs: 0 })
      view.setVisible(false)
      publish()
      console.error(`[${server.id}] could not load:`, error)
    }
  }
  updateViewVisibility()
}

async function activate(id) {
  if (!servers.some((server) => server.id === id)) throw new Error(`unknown server: ${id}`)
  activeId = id
  updateViewVisibility()
  publish()
  await loadActiveView()
  return publicModel()
}

function createWindow() {
  window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#0b0d12',
    show: false,
    webPreferences: {
      preload: join(sourceDir, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  window.loadFile(join(sourceDir, 'index.html'))
  window.once('ready-to-show', () => window.show())
  window.on('resize', layoutViews)
  window.on('close', (event) => {
    if (!quitting) {
      event.preventDefault()
      window.hide()
    }
  })
}

function createTray() {
  // macOS nativeImage cannot decode SVG: it yields an empty image, and Tray throws on one.
  // A tray failure must never prevent the window from showing, so this degrades instead.
  const icon = nativeImage.createFromPath(join(sourceDir, '..', 'assets', 'trayTemplate.png'))
  if (icon.isEmpty()) {
    console.error('dsh-mesh: tray icon failed to load; continuing without a tray')
    return
  }
  icon.setTemplateImage(true)
  tray = new Tray(icon)
  tray.setToolTip('dsh mesh')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show dsh mesh', click: () => { window.show(); window.focus() } },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit() } },
  ]))
  tray.on('click', () => { window.show(); window.focus() })
}

function startSupervisors() {
  for (const server of servers) {
    const supervisor = new ServerSupervisor(server)
    states.set(server.id, supervisor.state)
    supervisor.on('state', (state) => {
      states.set(server.id, state)
      updateViewVisibility()
      publish()
      if (server.id === activeId && state.status === 'up') void loadActiveView()
    })
    supervisors.set(server.id, supervisor)
    supervisor.start()
  }
}

async function maybeRecordHealthySmoke(server, view) {
  const outputDir = runtimeOption('mesh-smoke-dir', 'DSH_MESH_SMOKE_DIR')
  if (!outputDir) return
  await new Promise((resolve) => setTimeout(resolve, 1200))
  await mkdir(outputDir, { recursive: true })
  const image = await view.webContents.capturePage()
  const title = await view.webContents.executeJavaScript('document.title')
  await writeFile(join(outputDir, 'dsh-ui.png'), image.toPNG())
  await writeFile(join(outputDir, 'healthy.json'), `${JSON.stringify({ server: server.id, url: view.webContents.getURL(), title, capturedAt: new Date().toISOString() }, null, 2)}\n`)
  console.log(`SMOKE_HEALTHY ${view.webContents.getURL()} ${title}`)
  if (app.commandLine.hasSwitch('mesh-smoke-exit') || process.env.DSH_MESH_SMOKE_EXIT === '1') {
    quitting = true
    app.quit()
  }
}

async function recordDownSmoke() {
  const outputDir = runtimeOption('mesh-down-smoke-dir', 'DSH_MESH_DOWN_SMOKE_DIR')
  if (!outputDir) return
  const timeout = Number(runtimeOption('mesh-down-smoke-delay-ms', 'DSH_MESH_DOWN_SMOKE_DELAY_MS', '3500'))
  setTimeout(async () => {
    if (!window || window.isDestroyed()) return
    await mkdir(outputDir, { recursive: true })
    const image = await window.webContents.capturePage()
    await writeFile(join(outputDir, 'tunnel-down.png'), image.toPNG())
    await writeFile(join(outputDir, 'down.json'), `${JSON.stringify(publicModel(), null, 2)}\n`)
    console.log(`SMOKE_DOWN ${JSON.stringify(states.get(activeId))}`)
    if (app.commandLine.hasSwitch('mesh-smoke-exit') || process.env.DSH_MESH_SMOKE_EXIT === '1') {
      quitting = true
      app.quit()
    }
  }, timeout)
}

ipcMain.handle('mesh:initialize', () => publicModel())
ipcMain.handle('mesh:activate', (_event, id) => activate(id))
ipcMain.handle('mesh:retry', (_event, id) => {
  const supervisor = supervisors.get(id)
  if (!supervisor) throw new Error(`unknown server: ${id}`)
  supervisor.retryNow()
  return publicModel()
})

app.on('before-quit', () => {
  quitting = true
  for (const supervisor of supervisors.values()) supervisor.stop()
})
app.on('activate', () => { if (window) window.show() })

// Electron dispatches 'ready' only after this ESM entry module finishes evaluating, so a
// top-level `await app.whenReady()` deadlocks: the module never completes, the event never
// fires, and the app hangs with a bouncing dock icon and no window. Start from a callback
// instead, which lets module evaluation finish first.
async function start() {
  servers = await loadServers(runtimeOption('mesh-servers-file', 'DSH_MESH_SERVERS_FILE'))
  activeId = runtimeOption('mesh-active-server', 'DSH_MESH_ACTIVE_SERVER', servers[0].id)
  createWindow()
  try {
    createTray()
  } catch (error) {
    // The tray is an affordance, the window is the product: never let it block startup.
    console.error('dsh-mesh: tray unavailable:', error)
  }
  startSupervisors()
  void recordDownSmoke()
}

app.whenReady().then(start).catch((error) => {
  console.error('dsh-mesh: startup failed:', error)
  app.quit()
})
