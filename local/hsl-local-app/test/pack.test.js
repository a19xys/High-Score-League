const test = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  loadPack,
  loadPackFromDir,
  validatePack,
} = require("../src/pack");

const V2_PACK_EXAMPLE_PATH = path.resolve(
  __dirname,
  "..",
  "..",
  "examples",
  "pack.hsl-invaders-v2.example.json"
);

async function withTempDir(fn) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "hsl-pack-test-"));

  try {
    return await fn(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

function validPack() {
  return require(V2_PACK_EXAMPLE_PATH);
}

test("validatePack accepts required pack fields", () => {
  assert.deepEqual(validatePack(validPack()), []);
});

test("validatePack rejects missing required fields", () => {
  const errors = validatePack({
    packVersion: 2,
  });

  assert.ok(errors.includes("pack.json debe incluir gameId"));
  assert.ok(errors.includes("pack.json debe incluir mame"));
});

test("loadPack loads and annotates pack root", async () => {
  await withTempDir(async (dir) => {
    const packPath = path.join(dir, "pack.json");
    await fsp.writeFile(packPath, JSON.stringify(validPack()), "utf8");

    const result = loadPack(packPath);

    assert.equal(result.loaded, true);
    assert.equal(result.errors.length, 0);
    assert.equal(result.pack.packRoot, dir);
    assert.equal(result.pack.rom, "invaders");
    assert.equal(result.pack.contract.version, 2);
  });
});

test("loadPack loads a packVersion 2 lightweight pack", async () => {
  await withTempDir(async (dir) => {
    const raw = await fsp.readFile(V2_PACK_EXAMPLE_PATH, "utf8");
    const packPath = path.join(dir, "pack.json");
    await fsp.writeFile(packPath, raw, "utf8");

    const result = loadPack(packPath);

    assert.equal(result.loaded, true);
    assert.deepEqual(result.errors, []);
    assert.equal(result.pack.packVersion, 2);
    assert.equal(result.pack.contract.mame.romDir, path.join(dir, "roms"));
    assert.equal(result.pack.contract.capture.adapterPath, path.join(dir, "scripts", "invaders.lua"));
  });
});

test("loadPackFromDir loads pack.json from an external pack directory", async () => {
  await withTempDir(async (dir) => {
    await fsp.writeFile(path.join(dir, "pack.json"), JSON.stringify(validPack()), "utf8");

    const result = loadPackFromDir(dir);

    assert.equal(result.loaded, true);
    assert.equal(result.pack.packRoot, dir);
    assert.equal(result.pack.gameId, "space-invaders");
  });
});

test("loadPackFromDir reports missing pack.json clearly", async () => {
  await withTempDir(async (dir) => {
    const result = loadPackFromDir(dir);

    assert.equal(result.loaded, false);
    assert.equal(result.pack, null);
    assert.equal(result.errors.length, 0);
    assert.equal(result.packPath, path.join(dir, "pack.json"));
  });
});

test("rechazo explícito sin propagar campos ni metadatos de un pack 1", async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, "pack.json");
    await fsp.writeFile(path.join(dir, "metadata.json"), "{bad");
    for (const relativeExecutablePath of ["mame/mame.exe", "mame.exe"]) {
      const raw = JSON.stringify({ ...validPack(), packVersion: 1, mame: { relativeExecutablePath, workingDir: "." },
        contract: { version: 2 }, revisionManaged: true });
      await fsp.writeFile(file, raw);
      const result = loadPackFromDir(dir);
      assert.equal(result.code, "unsupported_pack_version");
      assert.match(result.errors[0], /formato de pack 1/);
      assert.equal(result.pack.contract, null);
      for (const key of ["mame", "metadata", "weekId", "rom", "revisionManaged"]) assert.equal(result.pack[key], undefined);
      assert.equal(await fsp.readFile(file, "utf8"), raw);
    }
  });
});

test("v2 hsl-invaders example is a valid lightweight pack manifest", async () => {
  const raw = await fsp.readFile(V2_PACK_EXAMPLE_PATH, "utf8");
  const pack = JSON.parse(raw);

  assert.deepEqual(validatePack(pack), []);
  assert.equal(JSON.stringify(pack).includes("mame.exe"), false);
  assert.equal(/^[A-Za-z]:[\\/]|^\.\.|^[\\/]|:\/\//.test(pack.mame.romPath), false);
  assert.equal(/^[A-Za-z]:[\\/]|^\.\.|^[\\/]|:\/\//.test(pack.capture.adapter), false);
  assert.equal(pack.runtime.type, "mame");
  assert.equal(pack.mame.romPath, "roms");
});
test("un pack 1 padre o configurado no aporta identidad, semana ni runtime a CLI", async () => {
  const { loadConfig } = require("../src/config");
  await withTempDir(async (dir) => {
    const app = path.join(dir, "app");
    const file = path.join(app, "config.json");
    await fsp.mkdir(app);
    const mame = { executablePath: "mame.exe", workingDir: "." };
    const source = JSON.stringify({ ...validPack(), packVersion: 1, mame });
    for (const packPath of [undefined, "selected.json"]) {
      await fsp.writeFile(path.resolve(app, packPath || "../pack.json"), source);
      await fsp.writeFile(file, JSON.stringify({ mame, packPath, userDataDir: dir }));
      const config = loadConfig(file, app, { environment: {} });
      assert.equal(config.packErrorCode, "unsupported_pack_version");
      assert.equal(config.packLoaded, false);
      assert.equal(config.pack, null);
      assert.equal(config.defaultWeekId, undefined);
      assert.equal(config.mame, undefined);
    }
  });
});
