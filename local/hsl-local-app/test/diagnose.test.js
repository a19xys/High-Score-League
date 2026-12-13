const test = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { buildDiagnoseReport } = require("../src/diagnose");

async function withTempDir(fn) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "hsl-diagnose-test-"));

  try {
    return await fn(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

async function createBaseConfig(root) {
  const pending = path.join(root, "events", "pending");
  const sent = path.join(root, "events", "sent");
  const failed = path.join(root, "events", "failed");
  const mameRoot = path.join(root, "mame");
  const executablePath = path.join(mameRoot, "mame.exe");
  const sessionFileAbs = path.join(root, ".hsl-session.json");

  await fsp.mkdir(pending, { recursive: true });
  await fsp.mkdir(sent, { recursive: true });
  await fsp.mkdir(failed, { recursive: true });
  await fsp.mkdir(mameRoot, { recursive: true });
  await fsp.writeFile(executablePath, "", "utf8");

  return {
    userDataDir: path.join(root, "userData"),
    eventsPendingDir: pending,
    eventsSentDir: sent,
    eventsFailedDir: failed,
    eventsPendingDirAbs: pending,
    eventsSentDirAbs: sent,
    eventsFailedDirAbs: failed,
    webBaseUrl: "http://localhost:3000",
    defaultWeekId: "week-1",
    supabaseUrl: "https://example.supabase.co",
    supabaseAnonKey: "anon-key",
    sessionFile: ".hsl-session.json",
    sessionFileAbs,
    clientVersion: "0.1.0",
    sharedMameRuntime: { configured: true, available: true, mameExecutablePath: executablePath, version: "0.287" },
    packLoaded: true,
    pack: { packVersion: 2, rom: "invaders", packRoot: root, contract: {
      version: 2, runtimeType: "mame", mame: { romDir: root, romPath: "roms" },
      capture: { mode: "plugin", pluginName: "hsl-score" },
    } },
  };
}

function hasEntry(entries, level, pattern) {
  return entries.some((entry) => entry.level === level && pattern.test(entry.message));
}

test("diagnose detects hsl-score globally active in plugin.ini", async () => {
  await withTempDir(async (dir) => {
    const config = await createBaseConfig(dir);
    await fsp.writeFile(path.join(path.dirname(config.sharedMameRuntime.mameExecutablePath), "plugin.ini"), "hsl-score 1\n");

    const report = await buildDiagnoseReport(config);

    assert.ok(hasEntry(report.sections.mame, "WARN", /activado globalmente/));
    assert.ok(report.recommendations.some((item) => /Desactiva hsl-score globalmente/.test(item)));
  });
});

test("diagnose does not fail when plugin.ini is absent", async () => {
  await withTempDir(async (dir) => {
    const config = await createBaseConfig(dir);

    const report = await buildDiagnoseReport(config);

    assert.ok(hasEntry(report.sections.mame, "INFO", /No se encontro plugin\.ini/));
    assert.equal(report.errors.some((entry) => /plugin\.ini/.test(entry.message)), false);
  });
});

test("diagnose confirms practice does not include the score plugin in launcher args", async () => {
  await withTempDir(async (dir) => {
    const config = await createBaseConfig(dir);

    const report = await buildDiagnoseReport(config);

    const practice = report.sections.launcher.find((item) => item.message.includes("practice v2"));
    assert.equal(practice.level, "OK");
    assert.ok(practice.detail.includes("-noplugins"));
    assert.ok(!practice.detail.includes("-plugin"));
  });
});

test("diagnose warns when webBaseUrl has no protocol", async () => {
  await withTempDir(async (dir) => {
    const config = await createBaseConfig(dir);
    config.webBaseUrl = "highscoreleague.com";

    const report = await buildDiagnoseReport(config);

    assert.ok(hasEntry(report.sections.config, "WARN", /webBaseUrl no incluye protocolo/));
  });
});

test("diagnose does not error only because no pack or MAME is active", async () => {
  await withTempDir(async (dir) => {
    const config = await createBaseConfig(dir);
    delete config.pack;
    config.packLoaded = false;
    config.packPath = path.join(dir, "pack.json");
    config.configSource = "config.json";

    const report = await buildDiagnoseReport(config);

    assert.ok(hasEntry(report.sections.mame, "INFO", /No hay un pack/));
    assert.equal(report.errors.some((entry) => /MAME|launcher/i.test(entry.message)), false);
  });
});

test("diagnose reports packVersion 2 missing shared runtime without treating it as embedded MAME", async () => {
  await withTempDir(async (dir) => {
    const config = await createBaseConfig(dir);
    config.userDataDir = path.join(dir, "userData");
    delete config.sharedMameRuntime;
    config.packLoaded = true;
    config.pack = {
      packVersion: 2,
      contract: {
        version: 2,
        runtimeType: "mame",
        mame: {
          romPath: "roms",
        },
        capture: {
          mode: "plugin",
          pluginName: "hsl-score",
          adapter: "scripts/invaders.lua",
        },
      },
    };

    const report = await buildDiagnoseReport(config);

    assert.ok(hasEntry(report.sections.pack, "INFO", /packVersion = 2/));
    assert.ok(hasEntry(report.sections.runtime, "INFO", /runtime MAME compartido no configurado/));
    assert.ok(hasEntry(report.sections.mame, "ERROR", /requiere runtime MAME compartido configurado/));
    assert.equal(report.sections.mame.some((entry) => /mame\.executablePath falta/.test(entry.message)), false);
  });
});

test("diagnose reports packVersion 2 shared runtime and practice args", async () => {
  await withTempDir(async (dir) => {
    const config = await createBaseConfig(dir);
    const sharedMame = path.join(dir, "runtime", "mame.exe");
    const romDir = path.join(dir, "pack", "roms");
    await fsp.mkdir(path.dirname(sharedMame), { recursive: true });
    await fsp.mkdir(romDir, { recursive: true });
    await fsp.writeFile(sharedMame, "binary", "utf8");
    config.sharedMameRuntime = {
      available: true,
      configured: true,
      mameExecutablePath: sharedMame,
      runtimeFile: path.join(config.userDataDir || dir, "runtime", "mame-runtime.json"),
      warnings: [],
    };

    config.packLoaded = true;
    config.pack = {
      packVersion: 2,
      rom: "invaders",
      contract: {
        version: 2,
        runtimeType: "mame",
        mame: {
          romDir,
          romPath: "roms",
        },
        capture: {
          mode: "plugin",
          pluginName: "hsl-score",
        },
      },
    };

    const report = await buildDiagnoseReport(config);

    assert.ok(hasEntry(report.sections.runtime, "OK", /mame\.exe compartido encontrado/));
    assert.ok(hasEntry(report.sections.mame, "OK", /runtime MAME compartido para practica/));
    assert.ok(hasEntry(report.sections.launcher, "OK", /practice v2 construye argumentos/));
    assert.ok(hasEntry(report.sections.launcher, "INFO", /competition v2 protegida permanece bloqueada/));
    assert.ok(hasEntry(report.sections.pack, "WARN", /cargador competitivo v2 no esta listo/));
  });
});

test("diagnose reports packVersion 2 capture loader when adapter exists", async () => {
  await withTempDir(async (dir) => {
    const config = await createBaseConfig(dir);
    const sharedMame = path.join(dir, "runtime", "mame.exe");
    const packRoot = path.join(dir, "pack");
    const romDir = path.join(packRoot, "roms");
    const adapterPath = path.join(packRoot, "scripts", "invaders.lua");
    await fsp.mkdir(path.dirname(sharedMame), { recursive: true });
    await fsp.mkdir(romDir, { recursive: true });
    await fsp.mkdir(path.dirname(adapterPath), { recursive: true });
    await fsp.writeFile(sharedMame, "binary", "utf8");
    await fsp.writeFile(adapterPath, "return {}", "utf8");
    config.userDataDir = path.join(dir, "userData");
    config.sharedMameRuntime = {
      available: true,
      configured: true,
      mameExecutablePath: sharedMame,
      runtimeFile: path.join(config.userDataDir, "runtime", "mame-runtime.json"),
      warnings: [],
    };

    config.packLoaded = true;
    config.packRoot = packRoot;
    config.pack = {
      packVersion: 2,
      packRoot,
      rom: "invaders",
      contract: {
        version: 2,
        runtimeType: "mame",
        mame: {
          romDir,
          romPath: "roms",
        },
        capture: {
          mode: "plugin",
          pluginName: "hsl-score",
          adapter: "scripts/invaders.lua",
          adapterPath,
        },
      },
    };

    const report = await buildDiagnoseReport(config);

    assert.ok(hasEntry(report.sections.pack, "OK", /cargador competitivo v2 disponible/));
    assert.ok(hasEntry(report.sections.launcher, "INFO", /competition v2 protegida permanece bloqueada/));
    assert.equal(report.recommendations.some((item) => /LOCAL-MAME-PACK-PLUGIN-LOADING-2/.test(item)), false);
  });
});

test("diagnose configured queue report does not expose Supabase anon key", async () => {
  await withTempDir(async (dir) => {
    const config = await createBaseConfig(dir);
    config.eventsSource = "explicit";
    config.supabaseAnonKey = "secret-dev-bridge-anon-key";

    const report = await buildDiagnoseReport(config);
    const serialized = JSON.stringify(report);

    assert.equal(serialized.includes("secret-dev-bridge-anon-key"), false);
  });
});

test("diagnose session summary does not expose tokens", async () => {
  await withTempDir(async (dir) => {
    const config = await createBaseConfig(dir);
    await fsp.writeFile(
      config.sessionFileAbs,
      JSON.stringify({
        schemaVersion: 1,
        supabaseUrl: config.supabaseUrl,
        user: {
          id: "user-1",
          email: "test@example.com",
        },
        session: {
          access_token: "secret-access-token",
          refresh_token: "secret-refresh-token",
        },
      }),
      "utf8"
    );

    const report = await buildDiagnoseReport(config);
    const serialized = JSON.stringify(report);

    assert.ok(hasEntry(report.sections.session, "OK", /revision/));
    assert.equal(serialized.includes("test@example.com"), false);
    assert.equal(serialized.includes("secret-access-token"), false);
    assert.equal(serialized.includes("secret-refresh-token"), false);
  });
});

test("diagnose classifies missing userData events as legacy for packVersion 2", async () => {
  await withTempDir(async (dir) => {
    const config = await createBaseConfig(dir);
    const legacyRoot = path.join(dir, "userData", "events");
    await fsp.rm(legacyRoot, { recursive: true, force: true });
    config.userDataDir = path.join(dir, "userData");
    config.eventsSource = "eventsBaseDir";
    config.eventQueueRole = "legacy-global";
    config.eventsBaseDirAbs = legacyRoot;
    config.eventsPendingDirAbs = path.join(legacyRoot, "pending");
    config.eventsSentDirAbs = path.join(legacyRoot, "sent");
    config.eventsFailedDirAbs = path.join(legacyRoot, "failed");

    config.packLoaded = true;
    config.pack = {
      packVersion: 2,
      rom: "invaders",
      weekId: "week-1",
      contract: {
        version: 2,
        runtimeType: "mame",
        mame: {
          romPath: "roms",
        },
        capture: {
          mode: "plugin",
          pluginName: "hsl-score",
        },
      },
    };

    const report = await buildDiagnoseReport(config);

    assert.ok(hasEntry(report.sections.queues, "INFO", /file queue global legacy\/CLI/));
    assert.ok(hasEntry(report.sections.queues, "INFO", /pending no existe/));
    assert.equal(report.errors.some((entry) => /No existe la carpeta pending/.test(entry.message)), false);
    assert.ok(hasEntry(report.sections.queues, "INFO", /plugin staging v2 se prepara por ejecucion/));
  });
});

test("diagnose derives scoped queue from active session without requiring it to exist", async () => {
  await withTempDir(async (dir) => {
    const config = await createBaseConfig(dir);
    config.userDataDir = path.join(dir, "userData");
    config.pack = { ...config.pack,
      gameId: "space-invaders",
      packId: "space-invaders-week-1",
      rom: "invaders",
      weekId: "week-1",
    };
    await fsp.writeFile(
      config.sessionFileAbs,
      JSON.stringify({
        schemaVersion: 1,
        supabaseUrl: config.supabaseUrl,
        user: {
          id: "User 1",
          email: "player@example.com",
        },
        session: {
          access_token: "secret-access-token",
          refresh_token: "secret-refresh-token",
        },
      }),
      "utf8"
    );

    const report = await buildDiagnoseReport(config);
    const serialized = JSON.stringify(report);

    assert.ok(hasEntry(report.sections.queues, "INFO", /scoped queue actual se derivo/));
    assert.equal(serialized.includes("user_user-1"), true);
    assert.equal(serialized.includes("pack_space-invaders-week-1"), true);
    assert.equal(serialized.includes("secret-access-token"), false);
    assert.equal(serialized.includes("secret-refresh-token"), false);
  });
});
