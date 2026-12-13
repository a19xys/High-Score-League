const test = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { evaluatePackReadiness } = require("../src/pack-readiness");

async function withTempDir(fn) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "hsl-readiness-test-"));

  try {
    return await fn(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

async function createReadyFixture(root, overrides = {}) {
  const packRoot = path.join(root, "pack");
  const mameRoot = path.join(root, "mame");
  const eventsRoot = path.join(root, "userData", "events");
  const scopedRoot = path.join(root, "userData", "players", "user", "packs", "pack");

  await fsp.mkdir(mameRoot, { recursive: true });
  await fsp.mkdir(path.join(packRoot, "roms"), { recursive: true });
  await fsp.writeFile(path.join(packRoot, "adapter.lua"), "return {}");
  await fsp.mkdir(path.join(eventsRoot, "pending"), { recursive: true });
  await fsp.mkdir(path.join(eventsRoot, "sent"), { recursive: true });
  await fsp.mkdir(path.join(eventsRoot, "failed"), { recursive: true });
  await fsp.mkdir(scopedRoot, { recursive: true });
  await fsp.writeFile(path.join(mameRoot, "mame.exe"), "binary", "utf8");
  await fsp.writeFile(path.join(packRoot, "roms", "invaders.zip"), "rom", "utf8");
  await fsp.writeFile(path.join(packRoot, "pack.json"), "{}", "utf8");

  return {
    autoSync: {
      message: "Sincronizacion automatica lista.",
      status: "idle",
    },
    config: {
      defaultWeekId: "week-1",
      eventsBaseDirAbs: eventsRoot,
      eventsFailedDirAbs: path.join(eventsRoot, "failed"),
      eventsPendingDirAbs: path.join(eventsRoot, "pending"),
      eventsSentDirAbs: path.join(eventsRoot, "sent"),
      sharedMameRuntime: {
        configured: true, available: true, runtimeRoot: mameRoot, mameExecutablePath: path.join(mameRoot, "mame.exe"), version: "0.287",
      },
      pack: {
        packVersion: 2,
        contract: {
          version: 2, mame: { romDir: path.join(packRoot, "roms"), romPath: "roms" },
          capture: { mode: "plugin", adapter: "adapter.lua", adapterPath: path.join(packRoot, "adapter.lua"), pluginName: "hsl-score" },
        },
        gameId: "space-invaders",
        metadataLoaded: false,
        metadataWarnings: [],
        packId: "space-invaders-week-1",
        packRoot,
        rom: "invaders",
        weekId: "week-1",
      },
      packLoaded: true,
      packPath: path.join(packRoot, "pack.json"),
      packRoot,
      webBaseUrl: "https://high-score-league.example",
    },
    membership: {
      canPlayCompetition: true,
      canSubmit: true,
      status: "member",
    },
    queue: {
      totals: {
        failed: 0,
        pending: 0,
        sent: 0,
      },
    },
    scope: {
      scopedQueueRoot: scopedRoot,
    },
    session: {
      email: "player@example.test",
      hasSession: true,
      remoteUsable: true,
      userId: "user-1",
    },
    weekCapability: {
      canPlayCompetition: true,
      publicState: "active",
      seasonId: "season-1",
      weekId: "week-1",
    },
    ...overrides,
  };
}

test("v2 sin integrity permite práctica, no competición protegida", async () => {
  await withTempDir(async (dir) => {
    const context = await createReadyFixture(dir);
    const result = evaluatePackReadiness(context);

    assert.equal(result.status, "warning");
    assert.equal(result.canPractice, true);
    assert.equal(result.canPlayCompetition, false);
    assert.equal(result.canCapture, true);
    assert.equal(result.canSubmit, false);
  });
});

test("packVersion 2 no trata userData/events como staging principal", async () => {
  await withTempDir(async (dir) => {
    const context = await createReadyFixture(dir);
    const sharedMame = path.join(dir, "runtime", "mame.exe");
    const romDir = path.join(context.config.packRoot, "roms");
    const legacyEventsRoot = path.join(dir, "userData", "events");
    await fsp.mkdir(path.dirname(sharedMame), { recursive: true });
    await fsp.mkdir(romDir, { recursive: true });
    await fsp.writeFile(sharedMame, "binary", "utf8");
    await fsp.writeFile(path.join(romDir, "invaders.zip"), "rom", "utf8");

    context.config.eventQueueRole = "legacy-global";
    context.config.eventsBaseDirAbs = legacyEventsRoot;
    context.config.eventsPendingDirAbs = path.join(legacyEventsRoot, "pending");
    context.config.eventsSentDirAbs = path.join(legacyEventsRoot, "sent");
    context.config.eventsFailedDirAbs = path.join(legacyEventsRoot, "failed");
    context.config.sharedMameRuntime = {
      available: true,
      configured: true,
      mameExecutablePath: sharedMame,
    };
    context.config.pack = {
      ...context.config.pack,
      packVersion: 2,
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

    const result = evaluatePackReadiness(context);
    const stagingChecks = result.checks.filter((item) => /^staging-(pending|sent|failed)$/.test(item.id));

    assert.deepEqual(stagingChecks, []);
    assert.equal(result.warnings.some((message) => /Staging pending no esta preparado/.test(message)), false);
    assert.equal(JSON.stringify(result).includes(path.join("userData", "events", "pending")), false);
  });
});

test("sin mame.exe bloquea practica y competicion", async () => {
  await withTempDir(async (dir) => {
    const context = await createReadyFixture(dir);
    context.config.sharedMameRuntime.available = false;

    const result = evaluatePackReadiness(context);

    assert.equal(result.status, "blocked");
    assert.equal(result.canPractice, false);
    assert.equal(result.canPlayCompetition, false);
    assert.match(result.message, /mame\.exe/i);
  });
});

test("sin directorio de ROM bloquea práctica", async () => {
  await withTempDir(async (dir) => {
    const context = await createReadyFixture(dir);
    context.config.pack.contract.mame.romDir = path.join(dir, "missing");

    const result = evaluatePackReadiness(context);

    assert.equal(result.status, "blocked");
    assert.equal(result.canPractice, false);
  });
});

test("sin sesion permite practica pero bloquea competicion y subida", async () => {
  await withTempDir(async (dir) => {
    const context = await createReadyFixture(dir, {
      membership: {
        canPlayCompetition: false,
        canSubmit: false,
        status: "no_session",
      },
      scope: null,
      session: {
        hasSession: false,
      },
    });

    const result = evaluatePackReadiness(context);

    assert.equal(result.canPractice, true);
    assert.equal(result.canPlayCompetition, false);
    assert.equal(result.canSubmit, false);
    assert.match(result.message, /sesion/i);
  });
});

test("membership not_member bloquea competicion y subida", async () => {
  await withTempDir(async (dir) => {
    const context = await createReadyFixture(dir, {
      membership: {
        canPlayCompetition: false,
        canSubmit: false,
        message: "No participas en esta temporada.",
        status: "not_member",
      },
    });

    const result = evaluatePackReadiness(context);

    assert.equal(result.status, "warning");
    assert.equal(result.canPractice, true);
    assert.equal(result.canPlayCompetition, false);
    assert.equal(result.canSubmit, false);
  });
});

test("membership unknown bloquea competir sin cache concluyente", async () => {
  await withTempDir(async (dir) => {
    const context = await createReadyFixture(dir, {
      membership: {
        canPlayCompetition: true,
        canSubmit: false,
        message: "No se pudo comprobar la participacion.",
        status: "unknown",
      },
    });

    const result = evaluatePackReadiness(context);

    assert.equal(result.status, "warning");
    assert.equal(result.canPractice, true);
    assert.equal(result.canPlayCompetition, false);
    assert.equal(result.canSubmit, false);
  });
});

test("membership checking bloquea Jugar con la misma razon de participacion", async () => {
  await withTempDir(async (root) => {
    const fixture = await createReadyFixture(root, {
      membership: {
        canPlayCompetition: false,
        canSubmit: false,
        status: "checking",
      },
    });
    const result = evaluatePackReadiness(fixture);
    const membership = result.checks.find((item) => item.id === "membership");

    assert.equal(result.canPlayCompetition, false);
    assert.equal(result.status, "warning");
    assert.equal(membership.level, "error");
    assert.equal(membership.message, "Comprobando participación.");
    assert.match(result.blockers.join(" "), /Comprobando participación/);
  });
});

test("falta weekId permite practica pero bloquea competicion y sync", async () => {
  await withTempDir(async (dir) => {
    const context = await createReadyFixture(dir);
    context.config.defaultWeekId = null;
    context.config.pack.weekId = null;

    const result = evaluatePackReadiness(context);

    assert.equal(result.canPractice, true);
    assert.equal(result.canPlayCompetition, false);
    assert.equal(result.canSubmit, false);
    assert.ok(result.checks.some((item) => item.id === "week-id" && item.level === "error"));
  });
});

test("metadata warnings y failed generan warnings no bloqueantes para practica", async () => {
  await withTempDir(async (dir) => {
    const context = await createReadyFixture(dir);
    context.config.pack.metadataWarnings = ["metadata.json: cover no existe."];
    context.queue.totals.failed = 1;

    const result = evaluatePackReadiness(context);

    assert.equal(result.status, "warning");
    assert.equal(result.canPractice, true);
    assert.equal(result.canPlayCompetition, false);
    assert.ok(result.warnings.some((message) => /metadata/i.test(message)));
    assert.ok(result.warnings.some((message) => /error/i.test(message)));
  });
});

test("un pack 1 no hereda capacidades de un runtime configurado", async () => {
  await withTempDir(async (dir) => {
    const context = await createReadyFixture(dir);
    context.config.pack.packVersion = 1;
    const result = evaluatePackReadiness(context);
    assert.equal(result.canPractice || result.canPlayCompetition || result.canCapture || result.canSubmit, false);
  });
});

test("packVersion 2 sin runtime compartido bloquea practica", async () => {
  await withTempDir(async (dir) => {
    const context = await createReadyFixture(dir);

    context.config.sharedMameRuntime = {
      available: false,
      configured: false,
    };
    context.config.pack = {
      ...context.config.pack,
      packVersion: 2,
      contract: {
        version: 2,
        runtimeType: "mame",
        mame: {
          romDir: path.join(context.config.packRoot, "roms"),
          romPath: "roms",
        },
        capture: {
          mode: "plugin",
          pluginName: "hsl-score",
        },
      },
    };

    const result = evaluatePackReadiness(context);

    assert.equal(result.status, "blocked");
    assert.equal(result.canPractice, false);
    assert.equal(result.canPlayCompetition, false);
    assert.match(result.message, /Runtime MAME compartido/i);
    assert.ok(result.checks.some((item) => item.id === "runtime-shared" && item.level === "error"));
  });
});

test("packVersion 2 con runtime y romDir permite practica pero no competicion", async () => {
  await withTempDir(async (dir) => {
    const context = await createReadyFixture(dir);
    const sharedMame = path.join(dir, "runtime", "mame.exe");
    const romDir = path.join(context.config.packRoot, "roms");
    await fsp.mkdir(path.dirname(sharedMame), { recursive: true });
    await fsp.mkdir(romDir, { recursive: true });
    await fsp.writeFile(sharedMame, "binary", "utf8");
    await fsp.writeFile(path.join(romDir, "invaders.zip"), "rom", "utf8");

    context.config.sharedMameRuntime = {
      available: true,
      configured: true,
      mameExecutablePath: sharedMame,
    };
    context.config.pack = {
      ...context.config.pack,
      packVersion: 2,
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

    const result = evaluatePackReadiness(context);

    assert.equal(result.status, "blocked");
    assert.equal(result.canPractice, true);
    assert.equal(result.canCapture, false);
    assert.equal(result.canPlayCompetition, false);
    assert.ok(result.checks.some((item) => item.id === "runtime-shared" && item.level === "ok"));
    assert.ok(result.checks.some((item) => item.id === "capture-mode-v2" && item.level === "ok"));
    assert.ok(result.checks.some((item) => item.id === "capture-plugin-v2" && item.level === "ok"));
    assert.ok(result.checks.some((item) => item.id === "capture-adapter-v2" && item.level === "error"));
    assert.ok(result.checks.some((item) => item.id === "capture-v2" && item.level === "error"));
  });
});

test("packVersion 2 sin ROM concreta bloquea practica y competicion", async () => {
  await withTempDir(async (dir) => {
    const context = await createReadyFixture(dir);
    const sharedMame = path.join(dir, "runtime", "mame.exe");
    const romDir = path.join(context.config.packRoot, "empty-roms");
    const adapterPath = path.join(context.config.packRoot, "scripts", "invaders.lua");
    await fsp.mkdir(path.dirname(sharedMame), { recursive: true });
    await fsp.mkdir(romDir, { recursive: true });
    await fsp.mkdir(path.dirname(adapterPath), { recursive: true });
    await fsp.writeFile(sharedMame, "binary", "utf8");
    await fsp.writeFile(adapterPath, "return {}", "utf8");

    context.config.sharedMameRuntime = {
      available: true,
      configured: true,
      mameExecutablePath: sharedMame,
    };
    context.config.pack = {
      ...context.config.pack,
      packVersion: 2,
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

    const result = evaluatePackReadiness(context);

    assert.equal(result.status, "blocked");
    assert.equal(result.canPractice, false);
    assert.equal(result.canPlayCompetition, false);
    assert.ok(result.checks.some((item) => item.id === "rom-file" && item.level === "error"));
    assert.match(result.message, /Falta la ROM necesaria: roms\/invaders\.zip/);
  });
});

test("packVersion 2 con adapter valido distingue loader de Competition protegida", async () => {
  await withTempDir(async (dir) => {
    const context = await createReadyFixture(dir);
    const sharedMame = path.join(dir, "runtime", "mame.exe");
    const romDir = path.join(context.config.packRoot, "roms");
    const adapterPath = path.join(context.config.packRoot, "scripts", "invaders.lua");
    await fsp.mkdir(path.dirname(sharedMame), { recursive: true });
    await fsp.mkdir(romDir, { recursive: true });
    await fsp.mkdir(path.dirname(adapterPath), { recursive: true });
    await fsp.writeFile(sharedMame, "binary", "utf8");
    await fsp.writeFile(path.join(romDir, "invaders.zip"), "rom", "utf8");
    await fsp.writeFile(adapterPath, "return {}", "utf8");

    context.config.sharedMameRuntime = {
      available: true,
      configured: true,
      mameExecutablePath: sharedMame,
    };
    context.config.pack = {
      ...context.config.pack,
      packVersion: 2,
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
          automatic: { version: 1, strategy: "invaders-game-mode-final-v1" },
        },
      },
    };

    const unprotected = evaluatePackReadiness(context);

    assert.equal(unprotected.canPractice, true);
    assert.equal(unprotected.canCapture, true);
    assert.equal(unprotected.canPlayCompetition, false);
    assert.equal(unprotected.status, "warning");
    assert.ok(unprotected.checks.some((item) => item.id === "capture-v2" && item.level === "ok"));
    assert.ok(unprotected.checks.some((item) => item.id === "competition-integrity-v2" && item.level === "warning"));

    context.config.pack.contract.mame.profiles = {
      practice: { cfgDir: null, launchArgs: [] },
      competition: {
        cfgDir: null,
        launchArgs: [],
        integrity: {
          version: 1,
          mameVersion: "0.287",
          dips: [{ portTag: ":IN2", mask: 3, value: 0, label: "Lives", settingLabel: "3" }],
        },
      },
    };
    context.config.pack.contract.mame.launchArgs = ["-video", "bgfx", "-bgfx_screen_chains", "crt-geom"];
    context.config.sharedMameRuntime.version = "0.287";
    context.config.sharedMameRuntime.source = "external/dev";
    await fsp.writeFile(path.join(context.config.packRoot, "competition-manifest.json"), "{}\n", "utf8");
    const result = evaluatePackReadiness({
      ...context,
      developerOverride: true,
      weekCapability: {
        ...context.weekCapability,
        currentConclusive: true,
        publishedPackId: context.config.pack.packId,
      },
    });

    assert.equal(result.canPractice, true);
    assert.equal(result.canCapture, true);
    assert.equal(result.canPlayCompetition, false);
    assert.equal(result.revisionStatus, "unknown");
    assert.equal(result.protectedCompetitionReady, false);
    assert.ok(result.checks.some((item) => item.id === "capture-v2" && item.level === "ok"));
    assert.ok(result.checks.some((item) => item.id === "competition-integrity-v2" && item.level === "warning"));
  });
});

test("renderer expone resumen visual y checks técnicos sin secretos", async () => {
  const [gamePanel, devTools, presentation] = await Promise.all([
    fsp.readFile(path.join(__dirname, "..", "gui", "renderer", "components", "game-panel.js"), "utf8"),
    fsp.readFile(path.join(__dirname, "..", "gui", "renderer", "components", "dev-tools.js"), "utf8"),
    fsp.readFile(path.join(__dirname, "..", "gui", "renderer", "product-presentation.js"), "utf8"),
  ]);

  assert.match(gamePanel, /deriveGameSummaryPresentation/);
  assert.match(presentation, /Pack listo/);
  assert.match(presentation, /Pack listo con avisos/);
  assert.match(presentation, /readiness\.canPractice/);
  assert.match(presentation, /readiness\.canPlayCompetition/);
  assert.match(devTools, /Preparación del pack/);
  assert.match(devTools, /readiness\.checks/);
  assert.equal(/access_token|refresh_token|Authorization/.test(`${gamePanel}\n${devTools}\n${presentation}`), false);
});
