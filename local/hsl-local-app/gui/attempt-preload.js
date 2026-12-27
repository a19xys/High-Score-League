const { ipcRenderer, contextBridge } = require('electron');
const action = (k) => () => ipcRenderer.invoke('attempt:command', k);
window.addEventListener('online', action('online'));
contextBridge.exposeInMainWorld('hslLauncher', {
  getState: action('state'),
  playCompetition: action('play'),
  practice: action('practice'),
  ranking: action('ranking'),
  onState: (fn) => ipcRenderer.on('attempt:state', (_, s) => fn(s)),
});
