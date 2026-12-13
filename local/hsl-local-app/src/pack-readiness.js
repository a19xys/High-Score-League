const fs = require("node:fs");
const path = require("node:path");
const { deriveCompetitionAccess } = require("./competition-access");
const { getV2CaptureReadiness, getV2CompetitionReadiness } = require("./mame-plugin-run");
const { isMameVersionCompatible } = require("./mame-version");
const { derivePackRevisionStatus, isRevisionManagedPack } = require("./pack-revision-status");

function isDirectory(targetPath) {
  if (!targetPath) {
    return false;
  }

  try {
    return fs.statSync(targetPath).isDirectory();
  } catch {
    return false;
  }
}

function isFile(targetPath) {
  if (!targetPath) {
    return false;
  }

  try {
    return fs.statSync(targetPath).isFile();
  } catch {
    return false;
  }
}

function check(id, level, label, message, technicalDetails = []) {
  return {
    id,
    label,
    level,
    message,
    technicalDetails: technicalDetails.filter(Boolean),
  };
}

function firstBlockingMessage(checks) {
  for (const id of ["pack-valid", "runtime-shared", "mame-executable", "mame-working-dir", "rom-dir", "rom-file"]) {
    const blocker = checks.find((item) => item.id === id && item.level === "error");
    if (blocker) return blocker.message;
  }
  return checks.find((item) => item.level === "error")?.message || null;
}

function summarizeStatus(checks) {
  if (checks.some((item) => item.level === "error")) {
    return "blocked";
  }

  if (checks.some((item) => item.level === "warning")) {
    return "warning";
  }

  if (checks.length === 0) {
    return "unknown";
  }

  return "ready";
}

function inferRomPath(config, rom) {
  const dir = config.pack?.contract?.mame?.romDir;
  return dir && rom ? path.join(dir, rom + ".zip") : null;
}

function expectedRomLabel(config, rom) {
  if (config?.pack?.contract?.version === 2 && config.pack.contract.mame?.romPath && rom) {
    return `${String(config.pack.contract.mame.romPath).replaceAll("\\", "/").replace(/\/+$/, "")}/${rom}.zip`;
  }

  return rom ? `roms/${rom}.zip` : "roms/<rom>.zip";
}

function buildTitle(status) {
  if (status === "ready") {
    return "Listo para jugar";
  }

  if (status === "warning") {
    return "Listo con avisos";
  }

  if (status === "blocked") {
    return "Requiere atencion";
  }

  return "Estado del pack desconocido";
}

function buildMessage({ checks, status, canPlayCompetition, canPractice, canSubmit }) {
  const blocker = firstBlockingMessage(checks);

  if (blocker) {
    return blocker;
  }

  if (status === "warning") {
    if (canPlayCompetition && !canSubmit) {
      return "Puedes jugar, pero la subida automatica no esta lista todavia.";
    }

    return "Puedes usar el pack, pero hay avisos que conviene revisar.";
  }

  if (canPlayCompetition && canPractice && canSubmit) {
    return "Puedes practicar, competir y sincronizar puntuaciones.";
  }

  if (canPractice && !canPlayCompetition) {
    return "Puedes practicar, pero la competicion necesita atencion.";
  }

  return "No se pudo determinar si el pack esta listo.";
}

function evaluatePackReadiness({
  config = {}, session = {}, membership = {}, weekCapability = {}, scope = null,
  queue = {}, autoSync = {}, developerOverride = false,
} = {}) {
  const checks = [];
  const pack = config.pack || null;
  const validPack = pack?.packVersion === 2 && pack.contract?.version === 2 &&
    !pack.errors?.length && !config.packErrors?.length;
  const sharedRuntime = config.sharedMameRuntime || {};
  const v2Capture = validPack ? getV2CaptureReadiness(config) : null;
  const v2Competition = validPack ? getV2CompetitionReadiness(config, { developerOverride }) : null;
  const revisionManaged = isRevisionManagedPack(pack || {});
  const installationVerified = Boolean(v2Competition?.manifestSha256)
    && pack.verifiedManifestSha256 === v2Competition.manifestSha256;
  const protectedCompetitionReady = revisionManaged && installationVerified && Boolean(v2Competition?.ok);
  const rom = pack?.rom || config.rom || null;
  const weekId = config.defaultWeekId || pack?.weekId || null;
  const romPath = inferRomPath(config, rom);

  if (config.packLoaded || pack) {
    checks.push(check("pack-json", "ok", "Pack", "pack.json cargado.", [config.packPath]));
  } else {
    checks.push(check("pack-json", "warning", "Pack", "No hay pack.json activo.", [config.packPath]));
  }

  if (config.packErrors?.length > 0) {
    checks.push(check("pack-valid", "error", "Pack", "El pack tiene errores de configuracion.", config.packErrors));
  } else {
    checks.push(check("pack-valid", "ok", "Pack", "Configuracion basica del pack valida."));
  }

  if (pack?.duplicatePackId) {
    checks.push(check(
      "pack-id-duplicate",
      "error",
      "Pack",
      "Hay otro pack con el mismo packId. Revisa las ubicaciones antes de continuar.",
      [pack.packId]
    ));
  }

  if (pack || config.packErrors?.length) {
    checks.push(check("pack-contract", validPack ? "ok" : "error", "Contrato",
      validPack ? "Pack de formato 2." : config.packErrors?.[0] || "Se requiere un pack válido de formato 2."));
  }

  const contractWarnings = (pack?.warnings || []).filter((item) => !(pack?.metadataWarnings || []).includes(item));

  if (contractWarnings.length > 0) {
    checks.push(check("pack-contract-warnings", "warning", "Contrato", "El contrato del pack tiene avisos no bloqueantes.", contractWarnings));
  }

  if (config.packRoot && isDirectory(config.packRoot)) {
    checks.push(check("pack-root", "ok", "Pack", "La carpeta del pack existe.", [config.packRoot]));
  } else if (config.packRoot) {
    checks.push(check("pack-root", "error", "Pack", "No encuentro la carpeta raiz del pack.", [config.packRoot]));
  }

  if (config.packPath && isFile(config.packPath)) {
    checks.push(check("pack-path", "ok", "Pack", "El archivo pack.json existe.", [config.packPath]));
  } else if (config.packPath && (config.packLoaded || pack)) {
    checks.push(check("pack-path", "error", "Pack", "No encuentro el archivo pack.json.", [config.packPath]));
  }

  for (const [id, label, value] of [
    ["pack-id", "Pack", pack?.packId || pack?.gameId || config.gameId],
    ["rom", "ROM", rom],
    ["week-id", "Competicion", weekId],
  ]) {
    checks.push(
      value
        ? check(id, "ok", label, `${label} configurado.`, [value])
        : check(id, id === "week-id" ? "error" : "error", label, `Falta ${label === "ROM" ? "ROM" : "un dato obligatorio del pack"}.`)
    );
  }

  if (pack?.metadataWarnings?.length > 0) {
    checks.push(check("metadata", "warning", "Metadata", "metadata.json tiene avisos no bloqueantes.", pack.metadataWarnings));
  } else {
    checks.push(check("metadata", "ok", "Metadata", pack?.metadataLoaded ? "metadata.json cargado." : "metadata.json no es obligatorio."));
  }

  if (validPack) {
    if (sharedRuntime.available) {
      const minimumVersion = pack?.contract?.runtime?.minVersion || null;
      const incompatible = Boolean(minimumVersion && sharedRuntime.version) && !isMameVersionCompatible(sharedRuntime.version, minimumVersion);
      checks.push(check(
        "runtime-shared",
        incompatible ? "error" : "ok",
        "MAME",
        incompatible
          ? `MAME ${sharedRuntime.version} no cumple la version minima ${minimumVersion} del pack.`
          : `Runtime MAME ${sharedRuntime.source === "bundled" ? "bundled" : "compartido"} encontrado.`,
        [sharedRuntime.mameExecutablePath, sharedRuntime.version ? `version=${sharedRuntime.version}` : null, minimumVersion ? `minVersion=${minimumVersion}` : null],
      ));
    } else if (sharedRuntime.configured) {
      checks.push(check("runtime-shared", "error", "MAME", "No se encontro mame.exe en el runtime compartido.", [
        sharedRuntime.mameExecutablePath,
        ...(sharedRuntime.errors || []),
      ]));
    } else {
      checks.push(check("runtime-shared", "error", "MAME", "Runtime MAME compartido no configurado."));
    }

    const capture = pack?.contract?.capture || {};
    const adapterExists = isFile(capture.adapterPath);

    checks.push(check(
      "capture-mode-v2",
      capture.mode === "plugin" ? "ok" : "error",
      "Captura",
      capture.mode === "plugin"
        ? "El pack declara captura mediante plugin."
        : "capture.mode debe ser plugin para la captura v2 actual.",
      [capture.mode ? `capture.mode=${capture.mode}` : "capture.mode ausente"]
    ));
    checks.push(check(
      "capture-plugin-v2",
      capture.pluginName ? "ok" : "error",
      "Plugin",
      capture.pluginName
        ? `Plugin de captura declarado: ${capture.pluginName}.`
        : "El pack v2 no declara capture.pluginName."
    ));
    checks.push(check(
      "capture-adapter-v2",
      adapterExists ? "ok" : "error",
      "Adaptador",
      adapterExists
        ? "Adaptador de captura encontrado dentro del pack."
        : capture.adapter
          ? "No encuentro el adaptador de captura declarado dentro del pack."
          : "El pack v2 no declara capture.adapter.",
      [capture.adapter ? `capture.adapter=${capture.adapter}` : null, capture.adapterPath]
    ));
    checks.push(check(
      "capture-v2",
      v2Capture.ok ? "ok" : "error",
      "Competicion",
      v2Capture.ok
        ? "Cargador competitivo v2 disponible; el plugin/adaptador se prepara por ejecucion."
        : "No se puede preparar el plugin/adaptador competitivo v2.",
      v2Capture.ok
        ? [
            `plugin=${v2Capture.pluginName}`,
            v2Capture.adapterPath,
          ]
        : v2Capture.errors
    ));
    checks.push(check(
      "competition-integrity-v2",
      protectedCompetitionReady ? "ok" : v2Capture.ok ? "warning" : "error",
      "Integridad",
      protectedCompetitionReady
        ? "Pack preparado para Competicion protegida local."
        : "Este pack sigue siendo valido, pero no esta preparado para Competicion protegida.",
      protectedCompetitionReady ? ["integrity.version=1"] : [
        ...v2Competition.errors,
        ...(revisionManaged && !installationVerified ? ["La instalación no tiene un manifiesto verificado vigente."] : []),
      ],
    ));
  }

  if (validPack && pack?.contract?.mame?.romDir) {
    if (isDirectory(pack.contract.mame.romDir)) {
      checks.push(check("rom-dir", "ok", "ROM", "Directorio de ROMs del pack encontrado.", [pack.contract.mame.romDir]));
    } else {
      checks.push(check("rom-dir", "error", "ROM", "No encuentro el directorio de ROMs del pack v2.", [pack.contract.mame.romDir]));
    }
  }

  if (romPath && isFile(romPath)) {
    checks.push(check("rom-file", "ok", "ROM", "ROM encontrada en roms/.", [romPath]));
  } else if (romPath) {
    checks.push(check("rom-file", "error", "ROM", "Falta la ROM necesaria: " + expectedRomLabel(config, rom) + ".", [romPath]));
  }

  if (session?.hasSession) {
    checks.push(check("session", "ok", "Sesion", "Sesion local encontrada.", [session.email]));
  } else {
    checks.push(check("session", "error", "Sesion", "Inicia sesion para jugar competicion."));
  }

  if (scope?.scopedQueueRoot) {
    checks.push(check("scope", "ok", "Cola scoped", "Cola separada por cuenta y pack preparada.", [scope.scopedQueueRoot]));
  } else {
    checks.push(check("scope", "error", "Cola scoped", "No se pudo preparar la cola local de esta cuenta y pack."));
  }

  if (membership?.status === "member") {
    checks.push(check("membership", "ok", "Participacion", "Participas en la temporada."));
  } else if (membership?.status === "checking") {
    checks.push(check("membership", "error", "Participacion", "Comprobando participación."));
  } else if (membership?.status === "unknown" || membership?.status === "error") {
    checks.push(check("membership", "warning", "Participacion", membership.message || "No se pudo comprobar la participacion.", [membership.technicalReason]));
  } else {
    checks.push(check("membership", "error", "Participacion", membership?.message || "No participas en esta temporada."));
  }

  if (weekCapability?.publicState === "active") {
    checks.push(check("week-capability", "ok", "Competicion", "La semana esta activa."));
  } else if (weekCapability?.publicState === "inactive") {
    checks.push(check("week-capability", "warning", "Competicion", "La semana todavia no esta activa."));
  } else if (weekCapability?.publicState === "closed") {
    checks.push(check("week-capability", "warning", "Competicion", "La semana esta cerrada."));
  } else if (weekCapability?.publicState === "unlinked") {
    checks.push(check("week-capability", "warning", "Competicion", "El pack no esta vinculado a una semana publica."));
  } else {
    checks.push(check("week-capability", "warning", "Competicion", "No se pudo confirmar el estado de la semana."));
  }

  if (config.webBaseUrl) {
    checks.push(check("web-base-url", "ok", "Sync", "Web configurada.", [config.webBaseUrl]));
  } else {
    checks.push(check("web-base-url", "error", "Sync", "Falta webBaseUrl para sincronizar puntuaciones."));
  }

  if (queue?.totals?.failed > 0) {
    checks.push(check("failed-queue", "warning", "Cola", "Hay puntuaciones con error que requieren atencion.", [`failed=${queue.totals.failed}`]));
  }

  if (autoSync?.status === "blocked" || autoSync?.status === "failed" || autoSync?.status === "partial_failed") {
    checks.push(check("auto-sync", "warning", "Auto-sync", autoSync.message || "Auto-sync requiere atencion.", [autoSync.reason]));
  } else {
    checks.push(check("auto-sync", "ok", "Auto-sync", autoSync?.message || "Auto-sync listo."));
  }

  const hasMame = checks.some((item) => item.id === "runtime-shared" && item.level === "ok");
  const hasRom = checks.some((item) => item.id === "rom-file" && item.level === "ok");
  const hasRomDir = checks.some((item) => item.id === "rom-dir" && item.level === "ok");
  const hasSession = Boolean(session?.hasSession);
  const hasScope = Boolean(scope?.scopedQueueRoot);
  const hasWeek = Boolean(weekId);
  const hasDuplicateConflict = Boolean(pack?.duplicatePackId || pack?.duplicateGroup);
  const canPractice = validPack && !hasDuplicateConflict && hasMame && hasRom && hasRomDir;
  const canCapture = Boolean(v2Capture?.ok);
  const revision = derivePackRevisionStatus({
    capability: weekCapability,
    installationVerified,
    localPackId: pack?.packId,
    pack,
    provenanceMode: v2Competition?.provenance?.mode,
    revisionManaged,
  });
  if (revisionManaged) {
    const copies = {
      current: "El pack coincide con la revisión publicada y su provenance está verificada.",
      outdated: "Hay una actualización disponible; Practice continúa disponible.",
      "current-unverified": "El pack coincide con la revisión publicada, pero falta verificar su provenance oficial.",
      unknown: "No se pudo confirmar la revisión publicada actual.",
    };
    checks.push(check(
      "pack-revision",
      revision.status === "current" ? "ok" : "warning",
      "Revisión",
      copies[revision.status],
      [revision.publishedPackId ? `publishedPackId=${revision.publishedPackId}` : null],
    ));
  }
  const competitionAccess = deriveCompetitionAccess({
    local: {
      captureReady: canCapture,
      protectedCompetitionReady,
      canPractice,
      canSubmitLocally: Boolean(hasSession && hasScope && hasWeek && config.webBaseUrl),
      hasCompetitionScope: hasScope,
      hasWeek,
      revisionManaged,
      revisionStatus: revision.status,
    },
    membership,
    session,
    week: weekCapability,
  });
  const canPlayCompetition = competitionAccess.canPlayCompetition;
  const canSubmit = competitionAccess.canSubmitNow;
  const status = summarizeStatus(checks.filter((item) => {
    if (item.id === "session" || item.id === "scope" || item.id === "membership" || item.id === "week-capability" || item.id === "web-base-url") {
      return false;
    }

    return true;
  }));
  const effectiveStatus = !canPractice
    ? "blocked"
    : status === "blocked"
      ? "blocked"
      : checks.some((item) => item.level === "warning") || !canSubmit
        ? "warning"
        : "ready";
  const blockers = checks.filter((item) => item.level === "error").map((item) => item.message);
  const warnings = checks.filter((item) => item.level === "warning").map((item) => item.message);

  return {
    blockers,
    canCapture,
    canPlayCompetition,
    canPractice,
    canSubmit,
    checks,
    competitionAccess,
    localCompetitionReady: canPractice && protectedCompetitionReady && hasScope && hasWeek,
    localSubmissionReady: Boolean(hasSession && hasScope && hasWeek && config.webBaseUrl),
    message: buildMessage({ checks, status: effectiveStatus, canPlayCompetition, canPractice, canSubmit }),
    status: effectiveStatus,
    title: buildTitle(effectiveStatus),
    protectedCompetitionReady,
    publishedPackId: revision.publishedPackId,
    revisionManaged,
    revisionStatus: revision.status,
    warnings,
  };
}

module.exports = {
  evaluatePackReadiness,
  inferRomPath,
};
