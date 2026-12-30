import { contextBridge, ipcRenderer } from 'electron';

/** All the selection window can do: say which box was drawn, or null. */
contextBridge.exposeInMainWorld('area', {
  done: (selection: { x: number; y: number; width: number; height: number } | null) =>
    ipcRenderer.send('aced-area:done', selection),
});
