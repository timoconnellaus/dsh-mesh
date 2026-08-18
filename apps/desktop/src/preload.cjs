const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('dshMesh', {
  initialize: () => ipcRenderer.invoke('mesh:initialize'),
  activate: (id) => ipcRenderer.invoke('mesh:activate', id),
  retry: (id) => ipcRenderer.invoke('mesh:retry', id),
  onState: (listener) => {
    const wrapped = (_event, value) => listener(value)
    ipcRenderer.on('mesh:state', wrapped)
    return () => ipcRenderer.removeListener('mesh:state', wrapped)
  },
})
