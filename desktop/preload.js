// Мост между окном и главным процессом. Наружу отдаём ровно четыре операции:
// всё остальное окно делает само через Web Serial, и расширять этот список
// без нужды не стоит — каждая строка здесь это дырка в изоляции.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('efir', {
  // Список COM-портов приходит от Chromium в ответ на запрос navigator.serial.
  onSerialPorts: (cb) => ipcRenderer.on('serial-ports', (_e, ports) => cb(ports)),
  chooseSerialPort: (portId) => ipcRenderer.send('serial-choose', portId),

  firmwareList: () => ipcRenderer.invoke('fw-list'),
  firmwareFile: (id, file, dir) => ipcRenderer.invoke('fw-read', id, file, dir),
  saveLog: (text) => ipcRenderer.invoke('save-log', text),
});
