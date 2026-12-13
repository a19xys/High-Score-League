const fsp = require("node:fs/promises");
const path = require("node:path");
const { APP_DIR } = require("./config");
const { getProductRuntime } = require("./product-runtime");

const TOP_LEVEL_PLUGIN_FILES = ["init.lua", "plugin.json", "config.example.lua", "hsl-plugin-integrity.json"];
const PLUGIN_SOURCE_DIRS = ["core", "games"];

function getRepoPluginDir(appDir = APP_DIR, options = {}) {
  const productRuntime = options.productRuntime || (options.isPackaged === false ? { isPackaged: false } : getProductRuntime());
  if (productRuntime.isPackaged) {
    if (!productRuntime.resourcesPath) throw new Error("No se pudo resolver resourcesPath para hsl-score empaquetado.");
    return path.join(productRuntime.resourcesPath, "hsl", "mame-plugin", "hsl-score");
  }
  return path.resolve(appDir, "..", "mame-plugin", "hsl-score");
}

async function pathIsDirectory(targetPath) {
  try {
    const stat = await fsp.stat(targetPath);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

async function listFilesRecursively(rootDir, baseDir = rootDir) {
  const entries = await fsp.readdir(rootDir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const entryPath = path.join(rootDir, entry.name);

    if (entry.isDirectory()) {
      files.push(...await listFilesRecursively(entryPath, baseDir));
      continue;
    }

    if (entry.isFile()) {
      files.push(path.relative(baseDir, entryPath));
    }
  }

  return files;
}

async function listPluginFilesToCopy(sourceDir) {
  const files = [];

  for (const filename of TOP_LEVEL_PLUGIN_FILES) {
    const filePath = path.join(sourceDir, filename);

    try {
      const stat = await fsp.stat(filePath);

      if (stat.isFile()) {
        files.push(filename);
      }
    } catch {
      // Missing optional source files are ignored; repo layout tests cover the expected set.
    }
  }

  for (const dirname of PLUGIN_SOURCE_DIRS) {
    const dirPath = path.join(sourceDir, dirname);

    if (await pathIsDirectory(dirPath)) {
      files.push(...await listFilesRecursively(dirPath, sourceDir));
    }
  }

  return files.sort((a, b) => a.localeCompare(b));
}

module.exports = {
  getRepoPluginDir,
  listPluginFilesToCopy,
};
