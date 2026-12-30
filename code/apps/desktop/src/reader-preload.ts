import { contextBridge, ipcRenderer } from 'electron';
import type { Reader } from './reader/reader';

/** All the page that draws a resume can do: take the file, print itself, hand back the picture. */
const reader: Reader = {
  file: () => ipcRenderer.invoke('reader:file'),
  print: () => ipcRenderer.invoke('reader:print'),
  done: (look, problem) => ipcRenderer.send('reader:done', look, problem),
};
contextBridge.exposeInMainWorld('reader', reader);
