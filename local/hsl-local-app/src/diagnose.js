const fsp = require("node:fs/promises");
const path = require("node:path");
const { getAuthState } = require("./auth");
const { buildMameArgs, DEFAULT_PLUGIN_NAME } = require("./mame-launcher");
const { getV2CaptureReadiness, getV2CompetitionReadiness } = require("./mame-plugin-run");
const { resolveScopedQueue } = require("./scoped-queue");
const { readSharedMameRuntime } = require("./shared-mame-runtime");

const REQUIRED_CONFIG_FIELDS = ["clientVersion"];

const PACK_OR_DEV_FIELDS = ["webBaseUrl", "defaultWeekId"];
const AUTH_CONFIG_FIELDS = ["supabaseUrl", "supabaseAnonKey"];

function add(report, section, level, message, detail = null) {
  const entry = { level, message, detail };
  report.sections[section].push(entry);

  if (level === "ERROR") {
    report.errors.push(entry);
  }

  if (level === "WARN") {
    report.warnings.push(entry);
  }

  return entry;
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim() !== "";
}

function hasUrlProtocol(value) {
  return typeof value === "string" && /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
}

function classifyEventQueue(config) {
  if (config.eventsSource === "scoped-user-pack") {
    return {
      missingLevel: "ERROR",
      name: "scoped queue actual",
      role: "scoped",
    };
  }

  if (config.pack?.contract?.version === 2) {
    return {
      missingLevel: "INFO",
      name: "file queue global legacy/CLI",
      role: "legacy-global",
    };
  }

  return {
    missingLevel: "ERROR",
    name: config.eventsSource === "explicit" ? "file queue configurada" : "file queue global legacy/CLI",
    role: config.eventsSource === "explicit" ? "configured-file-queue" : "legacy-global",
  };
}

async function getPathInfo(targetPath) {
  if (!isNonEmptyString(targetPath)) {
    return { exists: false, kind: "missing" };
  }

  try {
    const stat = await fsp.stat(targetPath);
    return {
      exists: true,
      isDirectory: stat.isDirectory(),
      isFile: stat.isFile(),
      kind: stat.isDirectory() ? "directory" : stat.isFile() ? "file" : "other",
    };
  } catch {
    return { exists: false, kind: "missing" };
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findGlobalPluginActivation(content, pluginName) {
  const pluginPattern = new RegExp(`^\\s*${escapeRegExp(pluginName)}\\s+1(?:\\s|$)`, "i");
  const lines = String(content).split(/\r?\n/);
  const matches = [];

  for (const [index, line] of lines.entries()) {
    if (/^\s*[#;]/.test(line)) {
      continue;
    }

    if (pluginPattern.test(line)) {
      matches.push({
        line: index + 1,
        text: line.trim(),
      });
    }
  }

  return matches;
}

async function inspectPluginIni(workingDir, pluginName) {
  const candidates = [
    path.join(workingDir, "plugin.ini"),
    path.join(workingDir, "ini", "plugin.ini"),
  ];
  const found = [];
  const active = [];

  for (const candidate of candidates) {
    const info = await getPathInfo(candidate);

    if (!info.exists || !info.isFile) {
      continue;
    }

    found.push(candidate);
    const content = await fsp.readFile(candidate, "utf8");
    const matches = findGlobalPluginActivation(content, pluginName);

    for (const match of matches) {
      active.push({
        path: candidate,
        ...match,
      });
    }
  }

  return {
    active,
    candidates,
    found,
  };
}

async function readSessionSummary(sessionFileAbs) {
  const info = await getPathInfo(sessionFileAbs);

  if (!info.exists) {
    return {
      exists: false,
      validJson: false,
      hasSession: false,
      email: null,
    };
  }

  if (!info.isFile) {
    return {
      exists: true,
      validJson: false,
      hasSession: false,
      email: null,
      error: "La ruta de sesión existe, pero no es un archivo.",
    };
  }

  try {
    const raw = await fsp.readFile(sessionFileAbs, "utf8");
    const data = JSON.parse(raw);

    return {
      exists: true,
      validJson: true,
      hasSession: Boolean(data.session),
      email: data.user?.email || null,
      userId: data.user?.id || null,
    };
  } catch (error) {
    return {
      exists: true,
      validJson: false,
      hasSession: false,
      email: null,
      error: error.message,
    };
  }
}

async function buildDiagnoseReport(config) {
  const sharedMameRuntime = config.sharedMameRuntime || (config.userDataDir ? readSharedMameRuntime(config) : null);
  const report = {
    sections: {
      config: [],
      events: [],
      mame: [],
      launcher: [],
      pack: [],
      queues: [],
      runtime: [],
      session: [],
    },
    warnings: [],
    errors: [],
    recommendations: [],
  };

  add(report, "config", config.configExists === false ? "INFO" : "OK", config.configExists === false ? "config.json no existe" : "config.json cargado");
  add(report, "config", "OK", `fuente efectiva: ${config.configSource || "config.json"}`);

  if (config.configExists === false) {
    add(report, "config", "INFO", "No hay config.json local; se usan pack/defaults");
  }

  if (config.packErrors?.length) {
    add(report, "pack", "ERROR", "Pack rechazado", config.packErrors);
  } else if (config.packLoaded) {
    add(report, "pack", "OK", "pack.json cargado", config.packPath);
  } else {
    add(report, "pack", "INFO", "No se encontró pack.json", config.packPath);
  }

  const userDataInfo = await getPathInfo(config.userDataDir);
  if (userDataInfo.exists && userDataInfo.isDirectory) {
    add(report, "runtime", "OK", "userDataDir existe", config.userDataDir);
  } else if (userDataInfo.exists) {
    add(report, "runtime", "ERROR", "userDataDir existe, pero no es una carpeta", config.userDataDir);
  } else {
    add(report, "runtime", "INFO", "userDataDir no existe todavía", config.userDataDir);
  }

  const eventQueue = classifyEventQueue(config);

  add(report, "runtime", "OK", `eventos resueltos desde ${config.eventsSource || "rutas finales"}`);
  add(report, "queues", "INFO", `cola activa clasificada como ${eventQueue.name}`);
  add(report, "runtime", "OK", "sesiones", "repositorio canonico por cuenta; ruta legacy reservada al migrador");

  if (sharedMameRuntime) {
    add(report, "runtime", sharedMameRuntime.configured ? "OK" : "INFO", sharedMameRuntime.configured
      ? `runtime MAME ${sharedMameRuntime.source || "compartido"} configurado${sharedMameRuntime.version ? ` (${sharedMameRuntime.version})` : ""}`
      : "runtime MAME compartido no configurado", sharedMameRuntime.runtimeFile);

    if (sharedMameRuntime.mameExecutablePath) {
      add(report, "runtime", "INFO", "mameExecutablePath compartido", sharedMameRuntime.mameExecutablePath);
    }

    if (sharedMameRuntime.available) {
      add(report, "runtime", "OK", `mame.exe ${sharedMameRuntime.source || "compartido"} encontrado`, sharedMameRuntime.mameExecutablePath);
    } else if (sharedMameRuntime.configured) {
      add(report, "runtime", "ERROR", "mame.exe compartido no disponible", [
        sharedMameRuntime.mameExecutablePath,
        ...(sharedMameRuntime.errors || []),
      ]);
    }

    for (const warning of sharedMameRuntime.warnings || []) {
      add(report, "runtime", "WARN", warning);
    }
  }

  for (const field of REQUIRED_CONFIG_FIELDS) {
    if (isNonEmptyString(config[field])) {
      add(report, "config", "OK", `${field} configurado`, config[field]);
    } else {
      add(report, "config", "WARN", `${field} falta o está vacío`);
    }
  }

  for (const field of PACK_OR_DEV_FIELDS) {
    if (isNonEmptyString(config[field])) {
      add(report, "config", "OK", `${field} configurado`);

      if (field === "webBaseUrl" && !hasUrlProtocol(config[field])) {
        add(report, "config", "WARN", "webBaseUrl no incluye protocolo http:// o https://", config[field]);
      }
    } else {
      add(report, "config", "INFO", `${field} no configurado en config global; puede venir de pack.json`);
    }
  }

  for (const field of AUTH_CONFIG_FIELDS) {
    if (isNonEmptyString(config[field])) {
      add(report, "config", "OK", `${field} configurado`);
    } else {
      add(report, "config", "WARN", `${field} falta o está vacío`);
    }
  }

  if (isNonEmptyString(config.eventsBaseDir)) {
    add(report, "config", "OK", "eventsBaseDir configurado", config.eventsBaseDir);
  }

  const eventDirs = [
    ["eventsPendingDir", "pending", config.eventsPendingDirAbs],
    ["eventsSentDir", "sent", config.eventsSentDirAbs],
    ["eventsFailedDir", "failed", config.eventsFailedDirAbs],
  ];

  for (const [field, label, dir] of eventDirs) {
    const info = await getPathInfo(dir);
    if (info.exists && info.isDirectory) {
      add(report, "events", "OK", `${field} existe`, dir);
      add(report, "queues", "OK", `${eventQueue.name}: ${label} existe`, dir);
    } else if (info.exists) {
      add(report, "events", "ERROR", `${field} existe, pero no es una carpeta`, dir);
      add(report, "queues", "ERROR", `${eventQueue.name}: ${label} existe, pero no es una carpeta`, dir);
    } else {
      add(report, "events", eventQueue.missingLevel, `No existe la carpeta ${label}`, dir);
      add(report, "queues", eventQueue.missingLevel, `${eventQueue.name}: ${label} no existe`, dir);
    }
  }

  if (config.packLoaded || config.pack) {
    add(report, "pack", "INFO", `packVersion = ${config.pack?.packVersion || "desconocida"}`);

    if (config.pack?.contract?.version === 2) {
      const capture = config.pack.contract.capture || {};
      add(report, "pack", "OK", `runtime.type = ${config.pack.contract.runtimeType || "desconocido"}`);
      add(report, "pack", "OK", `mame.romPath = ${config.pack.contract.mame?.romPath || "sin romPath"}`);
      add(
        report,
        "pack",
        capture.mode === "plugin" ? "OK" : "WARN",
        `capture.mode = ${capture.mode || "sin capture.mode"}`
      );

      if (capture.pluginName) {
        add(report, "pack", "OK", `capture.pluginName = ${capture.pluginName}`);
      } else {
        add(report, "pack", "WARN", "capture.pluginName no definido");
      }

      if (capture.adapter) {
        const adapterInfo = await getPathInfo(capture.adapterPath);
        add(
          report,
          "pack",
          adapterInfo.exists && adapterInfo.isFile ? "OK" : "WARN",
          adapterInfo.exists && adapterInfo.isFile
            ? `capture.adapter encontrado: ${capture.adapter}`
            : `capture.adapter no encontrado: ${capture.adapter}`,
          capture.adapterPath
        );
      } else {
        add(report, "pack", "WARN", "capture.adapter no definido");
      }
    }
  }

  if (config.pack?.contract?.version === 2) {
    const captureReadiness = getV2CaptureReadiness(config);
    const competitionReadiness = getV2CompetitionReadiness(config);

    if (sharedMameRuntime?.available) {
      add(report, "mame", "OK", "packVersion 2 usara runtime MAME compartido para practica", sharedMameRuntime.mameExecutablePath);
    } else {
      add(report, "mame", "ERROR", sharedMameRuntime?.configured
        ? "packVersion 2 requiere mame.exe compartido disponible"
        : "packVersion 2 requiere runtime MAME compartido configurado");
    }

    try {
      const practice = buildMameArgs({
        ...config,
        sharedMameRuntime,
      }, config.pack.rom || "invaders", "practice");
      add(report, "launcher", "OK", "practice v2 construye argumentos con MAME compartido", practice.args);
    } catch (error) {
      add(report, "launcher", "ERROR", `No se pudieron construir argumentos practice v2: ${error.message}`);
    }

    add(
      report,
      "pack",
      captureReadiness.ok ? "OK" : "WARN",
      captureReadiness.ok
        ? "cargador competitivo v2 disponible para preparacion por ejecucion"
        : "cargador competitivo v2 no esta listo para este pack",
      captureReadiness.ok
        ? [
            `plugin=${captureReadiness.pluginName}`,
            captureReadiness.adapterPath,
          ]
        : captureReadiness.errors
    );

    if (sharedMameRuntime?.mameExecutablePath) {
      const runtimeDir = path.dirname(sharedMameRuntime.mameExecutablePath);
      const pluginIni = await inspectPluginIni(runtimeDir, captureReadiness.pluginName || DEFAULT_PLUGIN_NAME);

      if (pluginIni.active.length > 0) {
        add(report, "mame", "WARN", `${captureReadiness.pluginName || DEFAULT_PLUGIN_NAME} parece activado globalmente en plugin.ini del runtime compartido`, pluginIni.active);
        report.recommendations.push(
          `Desactiva ${captureReadiness.pluginName || DEFAULT_PLUGIN_NAME} globalmente para que practica v2 no capture puntuaciones.`
        );
      } else if (pluginIni.found.length > 0) {
        add(report, "mame", "OK", `No se detecto ${captureReadiness.pluginName || DEFAULT_PLUGIN_NAME} activo globalmente en runtime compartido`, pluginIni.found);
      } else {
        add(report, "mame", "INFO", "No se encontro plugin.ini del runtime compartido en rutas conocidas", pluginIni.candidates);
      }
    }

    add(
      report,
      "launcher",
      competitionReadiness.ok ? "OK" : "INFO",
      competitionReadiness.ok
        ? "competition v2 protegida se prepara con plugin/adaptador aislado al lanzar"
        : "competition v2 protegida permanece bloqueada hasta corregir integrity/adapter/plugin",
      competitionReadiness.ok
        ? [
            "La GUI crea userData/runtime/runs/<runId> por ejecucion.",
            "El plugin escribe primero en staging de la ejecucion.",
          ]
        : competitionReadiness.errors
    );
  } else {
    add(report, "mame", "INFO", "No hay un pack de formato 2 activo.");
  }

  const authState = await getAuthState(config, { deferRemote: true });
  const session = {
    email: authState.email,
    exists: authState.hasSession,
    hasSession: authState.hasSession,
    sessionRevision: authState.sessionRevision,
    userId: authState.userId,
    validJson: !["corrupt", "recovery-required"].includes(authState.status),
  };

  if (!session.exists) {
    add(report, "session", "INFO", "No hay sesion canonica. Usa node app.js login <email> antes de submit.");
  } else if (!session.validJson) {
    add(report, "session", "WARN", "La sesion canonica requiere recuperacion.");
  } else if (session.hasSession) {
    add(report, "session", "OK", `sesion canonica encontrada; revision ${session.sessionRevision}`);
  } else {
    add(report, "session", "WARN", "La cuenta activa no contiene una sesion canonica valida.");
  }

  if (!session.exists) {
    add(report, "queues", "INFO", "scoped queue no resuelta: no hay sesion activa");
  } else if (!session.validJson) {
    add(report, "queues", "INFO", "scoped queue no resuelta: la sesion local no es JSON valido");
  } else if (session.hasSession && config.userDataDir && config.pack?.contract?.version === 2) {
    const scope = resolveScopedQueue(config, session);

    if (scope) {
      const scopedInfo = await getPathInfo(scope.scopedQueueRoot);
      add(
        report,
        "queues",
        scopedInfo.exists && scopedInfo.isDirectory ? "OK" : "INFO",
        scopedInfo.exists && scopedInfo.isDirectory
          ? "scoped queue actual existe para la sesion y pack activos"
          : "scoped queue actual se derivo, pero todavia no existe",
        scope.scopedQueueRoot
      );
      add(report, "queues", "INFO", "scoped pending", scope.scopedPendingDir);
      add(report, "queues", "INFO", "scoped sent", scope.scopedSentDir);
      add(report, "queues", "INFO", "scoped failed", scope.scopedFailedDir);
    } else {
      add(report, "queues", "INFO", "scoped queue no resuelta: falta identidad de jugador");
    }
  } else if (session.hasSession) {
    add(report, "queues", "INFO", "scoped queue no resuelta: falta userDataDir");
  } else {
    add(report, "queues", "INFO", "scoped queue no resuelta: el archivo local no contiene sesion activa");
  }

  if (config.pack?.contract?.version === 2) {
    add(
      report,
      "queues",
      "INFO",
      "plugin staging v2 se prepara por ejecucion",
      "La GUI prepara candidatos y compromisos en la carpeta aislada de la ejecución."
    );
  }

  if (report.errors.length > 0) {
    report.recommendations.push("Corrige los errores antes de usar practice, submit o submit-all.");
  }

  if (report.warnings.some((entry) => entry.message.includes("webBaseUrl") || entry.message.includes("supabase"))) {
    report.recommendations.push("Completa la configuración web/Auth antes de usar submit o submit-all.");
  }

  return report;
}

function formatDetail(detail) {
  if (detail === null || detail === undefined) {
    return [];
  }

  if (Array.isArray(detail)) {
    return detail.map((item) => {
      if (typeof item === "string") {
        return item;
      }

      if (item.path) {
        return `${item.path}:${item.line} ${item.text}`;
      }

      return JSON.stringify(item);
    });
  }

  return [String(detail)];
}

function printEntries(title, entries) {
  console.log(title);

  for (const entry of entries) {
    console.log(`[${entry.level}] ${entry.message}`);

    for (const detail of formatDetail(entry.detail)) {
      console.log(`      ${detail}`);
    }
  }

  console.log("");
}

function printDiagnoseReport(report) {
  console.log("");
  console.log("High Score League Local Diagnose");
  console.log("================================");
  console.log("");

  printEntries("Config", report.sections.config);
  printEntries("Pack", report.sections.pack);
  printEntries("Runtime", report.sections.runtime);
  printEntries("Eventos", report.sections.events);
  printEntries("Colas", report.sections.queues);
  printEntries("MAME", report.sections.mame);
  printEntries("Launcher", report.sections.launcher);
  printEntries("Sesión", report.sections.session);

  if (report.warnings.length > 0) {
    printEntries("Advertencias", report.warnings);
  }

  if (report.errors.length > 0) {
    printEntries("Errores", report.errors);
  }

  console.log("Recomendaciones");

  if (report.recommendations.length === 0) {
    console.log("[OK] No hay acciones manuales obligatorias detectadas.");
  } else {
    for (const recommendation of [...new Set(report.recommendations)]) {
      console.log(`[INFO] ${recommendation}`);
    }
  }

  console.log("");
}

async function diagnose(config) {
  const report = await buildDiagnoseReport(config);
  printDiagnoseReport(report);

  if (report.errors.length > 0) {
    process.exitCode = 1;
  }

  return report;
}

module.exports = {
  buildDiagnoseReport,
  diagnose,
  findGlobalPluginActivation,
  inspectPluginIni,
  printDiagnoseReport,
  readSessionSummary,
};
