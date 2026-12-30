// An empty page for make-icon.mjs to draw in.
const { app, BrowserWindow } = require('electron');
app.whenReady().then(() => new BrowserWindow({ show: false }).loadURL(process.argv.at(-1)));
