const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { loadPackFromDir } = require("../src/pack");

// Use real v2 parsing and local resources. Tests supply the child process.
module.exports = function practiceConfig(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hsl-practice-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const packRoot = path.join(root, "pack");
  const runtimeRoot = path.join(root, "mame");
  const mameExecutablePath = path.join(runtimeRoot, "mame.exe");
  fs.mkdirSync(runtimeRoot);
  fs.mkdirSync(path.join(packRoot, "roms"), { recursive: true });
  fs.mkdirSync(path.join(packRoot, "scripts"));
  fs.writeFileSync(mameExecutablePath, "fixture");
  fs.writeFileSync(path.join(packRoot, "roms", "invaders.zip"), "fixture");
  fs.writeFileSync(path.join(packRoot, "scripts", "capture.lua"), "return {}");
  fs.writeFileSync(path.join(packRoot, "pack.json"), JSON.stringify({
    packVersion: 2, packId: "invaders-test", gameId: "space-invaders", weekId: "week-1",
    rom: "invaders", webBaseUrl: "https://example.invalid", runtime: { type: "mame" },
    mame: { romPath: "roms" }, capture: { mode: "plugin", pluginName: "hsl-score", adapter: "scripts/capture.lua" },
  }));
  return {
    userDataDir: path.join(root, "profile"),
    pack: loadPackFromDir(packRoot).pack,
    sharedMameRuntime: { configured: true, available: true, runtimeRoot, mameExecutablePath, version: "0.287" },
  };
};
