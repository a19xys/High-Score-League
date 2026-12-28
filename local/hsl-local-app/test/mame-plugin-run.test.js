const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  getV2CaptureReadiness,
  getV2CompetitionReadiness,
} = require("../src/mame-plugin-run");
const { buildMameArgs } = require("../src/mame-launcher");
const { launchMame } = require("../src/mame-launcher");
const { writeCompetitionManifest } = require("../src/competition-manifest");
const { loadPackFromDir } = require("../src/pack");
async function withTempDir(fn) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "hsl-plugin-run-test-"));

  try {
    return await fn(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

async function createPluginSource(root) {
  const sourceDir = path.join(root, "app-plugin", "hsl-score");
  await fsp.mkdir(path.join(sourceDir, "core"), { recursive: true });
  await fsp.mkdir(path.join(sourceDir, "games"), { recursive: true });
  await fsp.writeFile(path.join(sourceDir, "init.lua"), "return {}", "utf8");
  await fsp.writeFile(path.join(sourceDir, "plugin.json"), JSON.stringify({ plugin: { version: "0.4.0" } }), "utf8");
  await fsp.writeFile(path.join(sourceDir, "core", "config.lua"), "return {}", "utf8");
  await fsp.writeFile(path.join(sourceDir, "games", "invaders.lua"), "return {}", "utf8");
  return sourceDir;
}

async function createV2Config(root, overrides = {}) {
  const packRoot = path.join(root, "pack");
  const adapterPath = path.join(packRoot, "scripts", "invaders.lua");
  const runtimeRoot = path.join(root, "runtime", "external-mame");
  await fsp.mkdir(path.dirname(adapterPath), { recursive: true });
  await fsp.writeFile(adapterPath, "return { observe_capture = function() end }", "utf8");
  await fsp.mkdir(path.join(packRoot, "roms"), { recursive: true });
  await fsp.writeFile(path.join(packRoot, "roms", "invaders.zip"), "fixture-rom", "utf8");
  await fsp.mkdir(path.join(packRoot, "artwork"), { recursive: true });
  await fsp.writeFile(path.join(packRoot, "artwork", "invaders.zip"), "fixture-artwork", "utf8");
  await fsp.writeFile(path.join(packRoot, "pack.json"), `${JSON.stringify({
    packVersion: 2,
    packId: "space-invaders-week-1",
    gameId: "space-invaders",
    rom: "invaders",
    weekId: "week-1",
    webBaseUrl: "https://highscoreleague.com",
    runtime: { type: "mame", minVersion: "0.287", recommendedVersion: "0.287" },
    mame: {
      romPath: "roms",
      artworkPath: "artwork",
      launchArgs: ["-video", "bgfx", "-bgfx_screen_chains", "crt-geom"],
      profiles: {
        practice: { launchArgs: [] },
        competition: {
          launchArgs: [],
          integrity: {
            version: 1,
            mameVersion: "0.287",
            dips: [{ portTag: ":IN2", mask: 3, value: 0, label: "Lives", settingLabel: "3" }],
          },
        },
      },
    },
    capture: {
      mode: "plugin",
      pluginName: "hsl-score",
      adapter: "scripts/invaders.lua",
      automatic: { version: 1, strategy: "invaders-game-mode-final-v1" },
    },
  }, null, 2)}\n`, "utf8");
  await fsp.mkdir(path.join(runtimeRoot, "plugins"), { recursive: true });
  await fsp.writeFile(path.join(runtimeRoot, "plugins", "boot.lua"), "return { source = 'external/dev' }", "utf8");
  await fsp.writeFile(path.join(runtimeRoot, "mame.exe"), "fixture-mame", "utf8");

  const config = {
    appDir: path.join(root, "app"),
    packRoot,
    userDataDir: path.join(root, "userData"),
    pack: {
      packVersion: 2,
      packId: "space-invaders-week-1",
      packRoot,
      contract: {
        version: 2,
        mame: {
          launchArgs: ["-video", "bgfx", "-bgfx_screen_chains", "crt-geom"],
          romDir: path.join(packRoot, "roms"),
          romPath: "roms",
          profiles: {
            practice: { cfgDir: null, cfgPath: null, integrity: null, launchArgs: [] },
            competition: {
              cfgDir: null,
              cfgPath: null,
              launchArgs: [],
              integrity: {
                version: 1,
                mameVersion: "0.287",
                dips: [{ portTag: ":IN2", mask: 3, value: 0, label: "Lives", settingLabel: "3" }],
              },
            },
          },
        },
        capture: {
          mode: "plugin",
          pluginName: "hsl-score",
          adapter: "scripts/invaders.lua",
          adapterPath,
          automatic: { version: 1, strategy: "invaders-game-mode-final-v1" },
        },
      },
    },
    sharedMameRuntime: {
      available: true,
      configured: true,
      mameExecutablePath: path.join(runtimeRoot, "mame.exe"),
      runtimeRoot,
      source: "external/dev",
      version: "0.287",
    },
    ...overrides,
  };
  const loaded = loadPackFromDir(packRoot);
  assert.equal(loaded.loaded, true);
  assert.deepEqual(loaded.errors, []);
  config.pack = loaded.pack;
  await writeCompetitionManifest(config.pack);
  return config;
}

test("getV2CaptureReadiness rejects unsafe adapter paths", async () => {
  await withTempDir(async (dir) => {
    const sourceDir = await createPluginSource(dir);
    const config = await createV2Config(dir);
    config.pack.contract.capture.adapter = "../outside.lua";
    config.pack.contract.capture.adapterPath = path.join(dir, "outside.lua");

    const readiness = getV2CaptureReadiness(config, { sourceDir });

    assert.equal(readiness.ok, false);
    assert.ok(readiness.errors.some((item) => /ruta relativa segura/.test(item)));
    assert.ok(readiness.errors.some((item) => /fuera de la carpeta/.test(item)));
  });
});

test("protected visual options are common-only for every normalized alias", async () => {
  await withTempDir(async (dir) => {
    const sourceDir = await createPluginSource(dir);
    const config = await createV2Config(dir);
    const aliases = [
      ["--video=bgfx"], ["/video", "bgfx"], ["-video:bgfx"],
      ["--bgfx_screen_chains=crt-geom"], ["-bgfx-screen-chains", "crt-geom"],
      ["/bgfx_screen_chains:crt-geom"],
    ];
    for (const args of aliases) {
      for (const mode of ["practice", "competition"]) {
        config.pack.contract.mame.profiles[mode].launchArgs = args;
        const readiness = getV2CompetitionReadiness(config, { developerOverride: true, sourceDir });
        assert.equal(readiness.ok, false, `${mode}: ${args.join(" ")}`);
        assert.ok(readiness.errors.some((item) => /ajustes visuales compartidos/.test(item)));
        config.pack.contract.mame.profiles[mode].launchArgs = [];
      }
    }
  });
});
