const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

// Electron's built-in PDF viewer requires a persistent partition. Keep it
// separate from the launcher and block network, permissions and other files.
function createManualReader({ BrowserWindow, session, openExternalFile, getParent }) {
  const readers = new Map();
  let partition;
  function pdfSession() {
    if (partition) return partition;
    partition = session.fromPartition("persist:hsl-manuals", { cache: false });
    partition.setPermissionRequestHandler((_contents, _permission, done) => done(false));
    partition.setPermissionCheckHandler(() => false);
    partition.webRequest.onBeforeRequest(({ url }, done) => {
      const internal = url.startsWith("chrome-extension://") || url.startsWith("chrome://resources/");
      done({ cancel: !internal && !readers.has(url) });
    });
    return partition;
  }

  return async function openManual(file, packRoot) {
    if (path.extname(file).toLowerCase() !== ".pdf") return openExternalFile(file);
    const resolved = await fs.promises.realpath(file);
    const root = await fs.promises.realpath(packRoot);
    const relative = path.relative(root, resolved);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || path.extname(resolved).toLowerCase() !== ".pdf") {
      return "El manual no pertenece a esta instalación.";
    }
    const url = pathToFileURL(resolved).href;
    const previous = readers.get(url);
    if (previous && !previous.isDestroyed()) {
      if (previous.isMinimized()) previous.restore();
      previous.show();
      previous.focus();
      return "";
    }
    const reader = new BrowserWindow({
      parent: getParent(), width: 920, height: 800, minWidth: 480, minHeight: 360,
      autoHideMenuBar: true, title: "Manual · High Score League", show: false,
      webPreferences: {
        session: pdfSession(), plugins: true, sandbox: true, contextIsolation: true,
        nodeIntegration: false, webSecurity: true, webviewTag: false, devTools: false,
        navigateOnDragDrop: false,
      },
    });
    reader.removeMenu();
    reader.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    reader.webContents.on("will-navigate", event => event.preventDefault());
    reader.webContents.on("will-redirect", event => event.preventDefault());
    reader.on("page-title-updated", event => event.preventDefault());
    readers.set(url, reader);
    reader.once("closed", () => {
      if (readers.get(url) === reader) readers.delete(url);
    });
    try {
      await reader.loadURL(url);
      if (!reader.isDestroyed()) reader.show();
      return "";
    } catch (error) {
      if (reader.isDestroyed()) return "";
      reader.destroy();
      return error.message;
    }
  };
}

module.exports = { createManualReader };
