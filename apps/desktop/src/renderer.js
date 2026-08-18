const tabs = document.querySelector('#tabs')
const status = document.querySelector('#status')
const statusDot = document.querySelector('#status-dot')
const statusTitle = document.querySelector('#status-title')
const statusDetail = document.querySelector('#status-detail')
const retry = document.querySelector('#retry')
let model

function render() {
  tabs.replaceChildren(...model.servers.map((server) => {
    const button = document.createElement('button')
    button.className = `tab${server.id === model.activeId ? ' active' : ''}`
    button.dataset.id = server.id
    const label = document.createElement('span')
    label.textContent = server.label
    const dot = document.createElement('span')
    dot.className = `dot ${model.states[server.id]?.status ?? 'connecting'}`
    button.append(label, dot)
    button.addEventListener('click', () => window.dshMesh.activate(server.id))
    return button
  }))
  const state = model.states[model.activeId] ?? { status: 'connecting', detail: 'Starting…' }
  status.classList.toggle('hidden', state.status === 'up')
  statusDot.className = `dot ${state.status}`
  statusTitle.textContent = state.status === 'connecting' ? 'Connecting…' : 'Server unavailable'
  const retrySuffix = state.retryInMs ? ` Retrying in ${Math.ceil(state.retryInMs / 1000)}s.` : ''
  statusDetail.textContent = `${state.detail}${retrySuffix}`
  retry.hidden = state.status === 'up'
}

window.dshMesh.onState((next) => { model = next; render() })
retry.addEventListener('click', () => window.dshMesh.retry(model.activeId))
model = await window.dshMesh.initialize()
render()
