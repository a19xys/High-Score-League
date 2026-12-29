const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

// Electron's built-in PDF viewer requires a persistent partition. Keep it
// separate from the launcher and block network, permissions and other files.
function lockNavigation(contents) {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", event => event.preventDefault());
  contents.on("will-redirect", event => event.preventDefault());
}

function createManualReader({ BrowserWindow, WebContentsView, session, openExternalFile, getParent, chrome, titleHeight }) {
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

  return async function openManual(file, packRoot, gameTitle) {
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
    const game = typeof gameTitle === "string" ? gameTitle.trim() : "";
    const title = game ? `High Score League · ${game} (Manual)` : "High Score League · Manual";
    const isolated = {
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
      webviewTag: false, devTools: false, navigateOnDragDrop: false,
    };
    // Only the local caption is rendered by the window. Keep Chromium's PDF
    // viewer in its own restricted session, without a bridge to the caption.
    const reader = new BrowserWindow({
      ...chrome, parent: getParent(), width: 920, height: 800, minWidth: 480, minHeight: 360,
      autoHideMenuBar: true, title, show: false, backgroundColor: "#0f172a",
      webPreferences: { ...isolated, partition: "hsl-manual-caption" },
    });
    reader.removeMenu();
    lockNavigation(reader.webContents);
    reader.on("page-title-updated", event => event.preventDefault());
    const pdf = new WebContentsView({
      webPreferences: { ...isolated, session: pdfSession(), plugins: true },
    });
    pdf.setBackgroundColor("#0f172a");
    lockNavigation(pdf.webContents);
    reader.contentView.addChildView(pdf);
    const layout = () => {
      const [width, height] = reader.getContentSize();
      pdf.setBounds({ x: 0, y: titleHeight, width, height: Math.max(0, height - titleHeight) });
    };
    reader.on("resize", layout);
    layout();
    readers.set(url, reader);
    reader.once("closed", () => {
      if (readers.get(url) === reader) readers.delete(url);
      if (!pdf.webContents.isDestroyed()) pdf.webContents.close();
    });
    try {
      await Promise.all([
        reader.loadFile(path.join(__dirname, "renderer", "manual.html"), {
          query: { title, platform: process.platform },
        }),
        pdf.webContents.loadURL(url),
      ]);
      if (!reader.isDestroyed()) {
        reader.show();
        pdf.webContents.focus();
      }
      return "";
    } catch (error) {
      if (reader.isDestroyed()) return "";
      reader.destroy();
      return error.message;
    }
  };
}

module.exports = { createManualReader };
