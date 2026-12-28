const test = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  getRepoPluginDir,
  listPluginFilesToCopy,
} = require("../src/product-plugin");

async function withTempDir(fn) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "hsl-sync-plugin-test-"));

  try {
    return await fn(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

async function writeFile(filePath, content = "test") {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await fsp.writeFile(filePath, content, "utf8");
}

async function createSourcePlugin(root) {
  const sourceDir = path.join(root, "repo", "local", "mame-plugin", "hsl-score");

  await writeFile(path.join(sourceDir, "init.lua"), "init");
  await writeFile(path.join(sourceDir, "plugin.json"), "{\"plugin\":\"hsl-score\"}");
  await writeFile(path.join(sourceDir, "config.example.lua"), "example");
  await writeFile(path.join(sourceDir, "config.lua"), "local config");
  await writeFile(path.join(sourceDir, "core", "attempt.lua"), "writer");
  await writeFile(path.join(sourceDir, "core", "nested", "helper.lua"), "helper");
  await writeFile(path.join(sourceDir, "games", "invaders-game-mode-final-v1.lua"), "game");
  await writeFile(path.join(sourceDir, "events", "pending", "score.json"), "{}");
  await writeFile(path.join(sourceDir, "events", "failed", "score.txt"), "failed");

  return sourceDir;
}

test("getRepoPluginDir resolves plugin source from local app dir", () => {
  const appDir = path.join("C:", "repo", "local", "hsl-local-app");

  assert.equal(
    getRepoPluginDir(appDir),
    path.resolve(appDir, "..", "mame-plugin", "hsl-score")
  );
});

test("listPluginFilesToCopy includes only versioned plugin source files", async () => {
  await withTempDir(async (dir) => {
    const sourceDir = await createSourcePlugin(dir);
    const files = await listPluginFilesToCopy(sourceDir);

    assert.ok(files.includes("init.lua"));
    assert.ok(files.includes("plugin.json"));
    assert.equal(files.includes("config.example.lua"), false);
    assert.ok(files.includes(path.join("core", "attempt.lua")));
    assert.ok(files.includes(path.join("core", "nested", "helper.lua")));
    assert.ok(files.includes(path.join("games", "invaders-game-mode-final-v1.lua")));
    assert.equal(files.includes("config.lua"), false);
    assert.equal(files.includes(path.join("events", "pending", "score.json")), false);
    assert.equal(files.includes(path.join("events", "failed", "score.txt")), false);
  });
});