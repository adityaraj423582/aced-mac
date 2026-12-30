const { contextBridge, ipcRenderer } = require('electron');

/** What the page can ask for. There is nothing that would give it a key. */
const names = [
  'customers',
  'dollars',
  'renews',
  'load',
  'check',
  'save',
  'remove',
  'choose',
  'tryOnce',
  'limit',
  'reopen',
  'signIn',
  'link',
];
contextBridge.exposeInMainWorld(
  'desk',
  Object.fromEntries(names.map((name) => [name, (...given) => ipcRenderer.invoke(name, ...given)])),
);
