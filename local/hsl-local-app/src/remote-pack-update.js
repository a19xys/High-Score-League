const crypto = require("node:crypto");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { readPackDirectory, getDirectoryKey } = require("./pack-directory");
const { loadPackFromDir } = require("./pack");
const { verifyCompetitionManifest, sha256 } = require("./competition-manifest");
const { findInstalledPackByIdForConfig, stagePackZipForUpdate } = require("./pack-importer");
const {
  cleanupDownloadedArtifact,
  downloadPackArtifact,
  requestPackDescriptor,
} = require("./remote-pack-import");
const {
  getPackProvenanceReceiptPath,
  readPackProvenanceReceipt,
  writePackProvenanceReceipt,
} = require("./pack-provenance");
const { isRemotePackId } = require("./pack-deeplink");
const { atomicWriteJson } = require("./secure-session-storage");

const { isRevisionManagedPack } = require("./pack-revision-status");

const UPDATE_JOURNAL_SCHEMA_VERSION = 1;
const UPDATE_STAGING_PREFIX = ".hsl-update-";
const UPDATE_BACKUP_PREFIX = ".hsl-update-backup-";
const TRANSACTION_ID_PATTERN = /^[0-9a-f]{24}$/;
const JOURNAL_PHASES = new Set([
  "prepared",
  "old-backed-up",
  "target-installed",
  "provenance-written",
  "core-committed",
  "post-commit-pending",
]);

class RemotePackUpdateError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "RemotePackUpdateError";
    this.code = code;
  }
}

function updateError(code, message) {
  return new RemotePackUpdateError(code, message);
}

function isInside(parentDir, childPath) {
  const relative = path.relative(path.resolve(parentDir), path.resolve(childPath));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function safeDirectChildName(value, prefix = null) {
  if (typeof value !== "string" || !value || value !== path.basename(value) || /[\\/\0]/.test(value)) return null;
  if (prefix && !value.startsWith(prefix)) return null;
  return value;
}

function journalDirectory(config = {}) {
  if (!config.userDataDir) throw updateError("library_unavailable", "No se pudo resolver userData para actualizar el pack.");
  return path.join(config.userDataDir, "pack-updates");
}

function journalPath(config, transactionId) {
  if (!TRANSACTION_ID_PATTERN.test(transactionId || "")) throw updateError("invalid_transaction", "La transacción de actualización no es válida.");
  return path.join(journalDirectory(config), `${transactionId}.json`);
}

function journalPayload(base, patch = {}, nowIso = new Date().toISOString()) {
  return {
    ...base,
    ...patch,
    schemaVersion: UPDATE_JOURNAL_SCHEMA_VERSION,
    updatedAt: nowIso,
  };
}

async function writeJournal(config, journal, options = {}) {
  const next = journalPayload(journal, options.patch || {}, options.nowIso);
  await (options.atomicWriteImpl || atomicWriteJson)(journalPath(config, next.transactionId), next);
  return next;
}

function validateJournal(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (value.schemaVersion !== UPDATE_JOURNAL_SCHEMA_VERSION || typeof value.transactionId !== "string" || !TRANSACTION_ID_PATTERN.test(value.transactionId)) return null;
  if (!JOURNAL_PHASES.has(value.phase) || !isRemotePackId(value.oldPackId) || !isRemotePackId(value.targetPackId)) return null;
  if (value.oldPackId === value.targetPackId) return null;
  if (value.oldFingerprint !== undefined && (typeof value.oldFingerprint !== "string"
      || !/^[0-9a-f]{64}:[0-9a-f]{64}$/.test(value.oldFingerprint))) return null;
  if (typeof value.weekId !== "string" || !value.weekId || typeof value.gameId !== "string" || !value.gameId) return null;
  if (!safeDirectChildName(value.packBasename) || value.packBasename.startsWith(".hsl-")) return null;
  if (value.stagingBasename !== `${UPDATE_STAGING_PREFIX}${value.transactionId}`) return null;
  if (value.backupBasename !== `${UPDATE_BACKUP_PREFIX}${value.transactionId}`) return null;
  if (typeof value.libraryKey !== "string" || !value.libraryKey) return null;
  if (![value.artifactSha256, value.manifestSha256].every((digest) => (
    typeof digest === "string" && /^[0-9a-f]{64}$/.test(digest)
  ))) return null;
  if (!Number.isSafeInteger(value.artifactSizeBytes) || value.artifactSizeBytes <= 0) return null;
  if (typeof value.provenanceCreated !== "boolean" || typeof value.targetReceiptPreexisting !== "boolean") return null;
  if (![value.createdAt, value.updatedAt].every((date) => (
    typeof date === "string"
    && !Number.isNaN(Date.parse(date))
    && new Date(date).toISOString() === date
  ))) return null;
  return { ...value };
}

async function configuredLibraryRoot(config) {
  const directory = await readPackDirectory(config);
  if (!directory.directoryPath || !directory.exists || directory.looksLikePackRoot) {
    throw updateError("library_unavailable", "La Biblioteca no está disponible para actualizar el pack.");
  }
  const root = path.resolve(directory.directoryPath);
  const stat = await fsp.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw updateError("library_unavailable", "La Biblioteca no es una carpeta segura.");
  return { libraryKey: getDirectoryKey(root), root, realRoot: await fsp.realpath(root) };
}

async function assertSafeTransactionPath(rootState, candidatePath, options = {}) {
  const resolved = path.resolve(candidatePath);
  if (path.dirname(resolved) !== rootState.root || !isInside(rootState.root, resolved)) {
    throw updateError("unsafe_update_path", "La ruta de actualización no pertenece a la Biblioteca.");
  }
  try {
    const stat = await fsp.lstat(resolved);
    if (stat.isSymbolicLink()) throw updateError("unsafe_update_path", "La actualización no admite enlaces simbólicos.");
    if (options.directory !== false && !stat.isDirectory()) throw updateError("unsafe_update_path", "La ruta de actualización no es una carpeta.");
    const real = await fsp.realpath(resolved);
    if (!isInside(rootState.realRoot, real)) throw updateError("unsafe_update_path", "La ruta real escapa de la Biblioteca.");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  return resolved;
}

async function readInstalledIdentity(packDir, expected = {}) {
  const loaded = loadPackFromDir(packDir);
  if (loaded.code === "unsupported_pack_version") throw updateError(loaded.code, "Formato de pack incompatible.");
  if (!loaded.loaded || loaded.errors?.length > 0 || !loaded.pack) {
    throw updateError("invalid_installation", "La instalación local no se puede verificar.");
  }
  for (const [field, value] of Object.entries(expected)) {
    if (value !== undefined && value !== null && loaded.pack[field] !== value) {
      throw updateError("revision_conflict", `La identidad local cambió en ${field}.`);
    }
  }
  if (!isRevisionManagedPack(loaded.pack)) {
    throw updateError("clean_install_required", "Esta revisión requiere una instalación limpia.");
  }
  const [packJsonBytes, manifest] = await Promise.all([
    fsp.readFile(path.join(packDir, "pack.json")),
    verifyCompetitionManifest(loaded.pack),
  ]);
  return {
    fingerprint: `${sha256(packJsonBytes)}:${manifest.manifestSha256}`,
    manifest,
    pack: loaded.pack,
    packDir: path.resolve(packDir),
  };
}

function matchingProvenance(config, journal) {
  return readPackProvenanceReceipt(config, journal.targetPackId, {
    artifactSha256: journal.artifactSha256,
    artifactSizeBytes: journal.artifactSizeBytes,
    competitionManifestSha256: journal.manifestSha256,
  });
}

async function removeTransactionProvenance(config, journal) {
  if (journal.targetReceiptPreexisting) return false;
  const receipt = matchingProvenance(config, journal);
  if (!receipt.ok || !receipt.receiptPath) return false;
  if (receipt.receipt?.importedAt !== journal.createdAt) return false;
  const expectedPath = getPackProvenanceReceiptPath(config, journal.targetPackId);
  if (path.resolve(receipt.receiptPath) !== path.resolve(expectedPath)) return false;
  await fsp.rm(expectedPath, { force: true });
  return true;
}

async function safeRemoveTransactionDir(rootState, targetPath, prefix, expectedPackId = null) {
  const safe = await assertSafeTransactionPath(rootState, targetPath);
  if (!safeDirectChildName(path.basename(safe), prefix)) throw updateError("unsafe_update_path", "El prefijo de la carpeta transaccional no es válido.");
  try { await fsp.lstat(safe); }
  catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  if (expectedPackId) await readInstalledIdentity(safe, { packId: expectedPackId });
  await fsp.rm(safe, { recursive: true, force: false });
  return true;
}

async function assertCommittedTarget(config, journal, finalDir) {
  const identity = await readInstalledIdentity(finalDir, {
    packId: journal.targetPackId, gameId: journal.gameId, weekId: journal.weekId,
  });
  if (identity.manifest.manifestSha256 !== journal.manifestSha256 || !matchingProvenance(config, journal).ok) {
    throw updateError("revision_conflict", "La instalación no coincide con el manifiesto y el recibo de la actualización.");
  }
}

async function hasPendingPackUpdate(config, libraryKey, basename) {
  const directory = journalDirectory(config);
  let entries;
  try { entries = await fsp.readdir(directory, { withFileTypes: true }); }
  catch (error) { return error.code !== "ENOENT"; }
  for (const entry of entries) {
    if (!/^[0-9a-f]{24}\.json$/.test(entry.name)) continue;
    if (!entry.isFile()) return true;
    try {
      const journal = validateJournal(JSON.parse(await fsp.readFile(path.join(directory, entry.name), "utf8")));
      if (!journal || entry.name !== journal.transactionId + ".json" || (journal.libraryKey === libraryKey && journal.packBasename.toLowerCase() === basename.toLowerCase())) return true;
    } catch { return true; }
  }
  return false;
}

async function removeJournal(config, transactionId) {
  await fsp.rm(journalPath(config, transactionId), { force: true });
}

async function recoverOnePackUpdate(config, rawJournal, options = {}) {
  const journal = validateJournal(rawJournal);
  if (!journal) return { status: "invalid-journal" };
  const rootState = await configuredLibraryRoot(config);
  if (journal.libraryKey !== rootState.libraryKey) return { journal, status: "library-mismatch" };
  const finalDir = await assertSafeTransactionPath(rootState, path.join(rootState.root, journal.packBasename));
  const stagingDir = await assertSafeTransactionPath(rootState, path.join(rootState.root, journal.stagingBasename));
  const backupDir = await assertSafeTransactionPath(rootState, path.join(rootState.root, journal.backupBasename));

  const ambiguous = { journal, status: "ambiguous-preserved" };
  const coreCommitted = ["core-committed", "post-commit-pending"].includes(journal.phase);
  // Only an absent directory is free. Missing files inside it mean an unknown installation.
  async function inspect(dir, packId) {
    try { await fsp.lstat(dir); }
    catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
    const identity = await readInstalledIdentity(dir, { packId, gameId: journal.gameId, weekId: journal.weekId });
    const matches = identity.pack.packId === journal.targetPackId
      ? identity.manifest.manifestSha256 === journal.manifestSha256
      : identity.pack.packId === journal.oldPackId && (!journal.oldFingerprint || identity.fingerprint === journal.oldFingerprint);
    if (!matches) throw updateError("revision_conflict", "Identidad de recuperación no verificada.");
    return identity;
  }
  let final, backup, stage;
  try {
    [final, backup, stage] = await Promise.all([
      inspect(finalDir), inspect(backupDir, journal.oldPackId), inspect(stagingDir, journal.targetPackId),
    ]);
  } catch { return ambiguous; }
  const receipt = matchingProvenance(config, journal);
  if ((receipt.exists || journal.targetReceiptPreexisting) && !receipt.ok) return ambiguous;
  const targetInstalled = final?.pack.packId === journal.targetPackId;
  if (coreCommitted) {
    if (!targetInstalled || !receipt.ok || stage) return ambiguous;
    await options.onBookkeeping?.(journal, final.pack);
    await assertCommittedTarget(config, journal, finalDir);
    if (backup) {
      await inspect(backupDir, journal.oldPackId);
      await assertCommittedTarget(config, journal, finalDir);
      await safeRemoveTransactionDir(rootState, backupDir, UPDATE_BACKUP_PREFIX, journal.oldPackId);
    }
    await removeJournal(config, journal.transactionId);
    return { journal, pack: final.pack, status: "target-converged" };
  }

  if (targetInstalled) {
    if (!backup || stage) return ambiguous;
    await fsp.rename(finalDir, stagingDir);
  } else if (Boolean(final) === Boolean(backup)) {
    return ambiguous;
  }
  if (backup) await fsp.rename(backupDir, finalDir);
  if (stage || targetInstalled) await safeRemoveTransactionDir(rootState, stagingDir, UPDATE_STAGING_PREFIX, journal.targetPackId);
  await removeTransactionProvenance(config, journal);
  await removeJournal(config, journal.transactionId);
  return { journal, status: targetInstalled ? "target-rolled-back" : backup ? "old-restored" : "old-preserved" };
}

async function recoverPackUpdates(config, options = {}) {
  const directory = journalDirectory(config);
  let entries;
  try { entries = await fsp.readdir(directory, { withFileTypes: true }); }
  catch (error) { return error?.code === "ENOENT" ? [] : [{ status: "journal-directory-unavailable" }]; }
  const results = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isFile() || !/^[0-9a-f]{24}\.json$/.test(entry.name)) continue;
    const filePath = path.join(directory, entry.name);
    try {
      const stat = await fsp.lstat(filePath);
      if (stat.isSymbolicLink()) { results.push({ status: "invalid-journal" }); continue; }
      const parsed = JSON.parse(await fsp.readFile(filePath, "utf8"));
      if (entry.name !== parsed?.transactionId + ".json") { results.push({ status: "invalid-journal" }); continue; }
      results.push(await recoverOnePackUpdate(config, parsed, options));
    } catch {
      results.push({ status: "invalid-journal" });
    }
  }
  return results;
}

function classifyUpdateFailure(error) {
  const code = String(error?.code || "");
  if (code === "unsupported_pack_version") return "unsupported-pack-version";
  if (code === "clean_install_required") return "clean-install-required";
  if (code === "invalid_official_manifest") return "invalid-pack";
  if (code === "revision_unknown") return "revision-unknown";
  if (code === "target_not_current") return "target-not-current";
  if (code === "revision_conflict") return "revision-conflict";
  if (code === "operation_busy") return "operation-busy";
  if (code === "library_unavailable") return "library-unavailable";
  if (code === "cancelled") return "cancelled";
  if (code === "download_integrity_failed") return "download-integrity-failed";
  if (code === "pack_unavailable") return "pack-unavailable";
  if (code === "requires_login") return "requires-login";
  if (code === "offline") return "offline";
  if (code === "unexpected_pack_id") return "unexpected-pack-id";
  return "remote-error";
}

async function executeRemotePackUpdate(options = {}) {
  const config = options.config || {};
  const old = options.oldPack || {};
  const targetPackId = options.targetPackId;
  if (!isRemotePackId(targetPackId) || !isRemotePackId(old.packId) || old.packId === targetPackId) {
    return { status: "revision-conflict" };
  }
  let download = null;
  let journal = null;
  let rootState = null;
  let stagingDir = null;
  let stagedManifest = null;
  try {
    rootState = await configuredLibraryRoot(config);
    const finalDir = await assertSafeTransactionPath(rootState, old.packDir);
    if (path.dirname(finalDir) !== rootState.root) throw updateError("revision_conflict", "El pack no es hijo directo de la Biblioteca.");
    if (await hasPendingPackUpdate(config, rootState.libraryKey, path.basename(finalDir))) {
      throw updateError("revision_conflict", "Queda una actualización pendiente de revisión.");
    }
    let initial;
    try {
      initial = await readInstalledIdentity(finalDir, {
        gameId: old.gameId, packId: old.packId, weekId: old.weekId,
      });
    } catch (error) {
      if (["revision_conflict", "unsupported_pack_version"].includes(error.code)) throw error;
      return { status: "clean-install-required", diagnosticCode: error.code || "invalid_installation" };
    }
    const sourceReceipt = readPackProvenanceReceipt(config, initial.pack.packId, {
      competitionManifestSha256: initial.manifest.manifestSha256,
    });
    if (sourceReceipt.exists && !sourceReceipt.ok) throw updateError("revision_conflict", "El recibo local contradice el manifiesto.");
    const existingTarget = await findInstalledPackByIdForConfig(config, targetPackId);
    if (existingTarget) throw updateError("revision_conflict", "La revisión target ya existe en otra instalación.");

    options.onPhase?.("Preparando actualización…");
    const descriptorResult = await (options.requestPackDescriptorImpl || requestPackDescriptor)({
      ...options,
      packId: targetPackId,
    });
    if (descriptorResult.status !== "ready") return descriptorResult;
    options.onPhase?.("Descargando actualización…");
    download = await (options.downloadPackArtifactImpl || downloadPackArtifact)({
      descriptor: descriptorResult.descriptor,
      fetchImpl: options.fetchImpl,
      maxPackBytes: options.maxPackBytes,
      signal: options.signal,
      tempBaseDir: options.tempBaseDir,
      timeoutMs: options.downloadTimeoutMs,
    });
    const transactionId = (options.createTransactionId || (() => crypto.randomBytes(12).toString("hex")))();
    if (!TRANSACTION_ID_PATTERN.test(transactionId)) throw updateError("invalid_transaction", "No se pudo crear una transacción segura.");
    stagingDir = path.join(rootState.root, `${UPDATE_STAGING_PREFIX}${transactionId}`);
    const backupDir = path.join(rootState.root, `${UPDATE_BACKUP_PREFIX}${transactionId}`);
    await Promise.all([
      assertSafeTransactionPath(rootState, stagingDir),
      assertSafeTransactionPath(rootState, backupDir),
    ]);
    options.onPhase?.("Verificando actualización…");
    const staged = await (options.stagePackZipForUpdateImpl || stagePackZipForUpdate)(
      download.filePath,
      stagingDir,
      { ...(options.importOptions || {}), expectedPackId: targetPackId },
    );
    stagedManifest = staged.manifest?.manifestSha256;
    if (!isRevisionManagedPack(staged.pack)) throw updateError("invalid_official_manifest", "Revisión de destino incompleta.");
    if (staged.pack.packId !== targetPackId
        || staged.pack.weekId !== initial.pack.weekId
        || staged.pack.gameId !== initial.pack.gameId) {
      throw updateError("revision_conflict", "La revisión target no pertenece a la misma familia.");
    }
    let beforeCommit;
    try {
      beforeCommit = await readInstalledIdentity(finalDir, {
        gameId: initial.pack.gameId,
        packId: initial.pack.packId,
        weekId: initial.pack.weekId,
      });
    } catch {
      throw updateError("revision_conflict", "El pack local cambió durante la actualización.");
    }
    if (beforeCommit.fingerprint !== initial.fingerprint) throw updateError("revision_conflict", "El pack local cambió durante la actualización.");
    const existingReceipt = readPackProvenanceReceipt(config, targetPackId);
    if (existingReceipt.exists && !existingReceipt.ok) throw updateError("revision_conflict", "Existe provenance previa incompatible para el target.");
    if (existingReceipt.ok && !readPackProvenanceReceipt(config, targetPackId, {
      artifactSha256: descriptorResult.descriptor.artifact.sha256,
      artifactSizeBytes: download.bytes,
      competitionManifestSha256: staged.manifest.manifestSha256,
    }).ok) {
      throw updateError("revision_conflict", "Existe provenance previa distinta para el target.");
    }
    if (await options.isOperationBlocked?.()) throw updateError("operation_busy", "Cierra MAME o la otra operación antes de actualizar.");
    const authority = await options.ensureFreshCapability?.(initial.pack.weekId);
    const capability = authority?.capability || authority;
    if (authority?.ok !== true || capability?.currentConclusive !== true || !isRemotePackId(capability.publishedPackId)) {
      throw updateError("revision_unknown", "No se pudo confirmar la revisión publicada.");
    }
    if (capability.publishedPackId !== targetPackId) {
      throw updateError("target_not_current", "La revisión solicitada ya no es la publicada.");
    }
    const nowIso = options.nowIso || new Date().toISOString();
    journal = await writeJournal(config, {
      artifactSha256: descriptorResult.descriptor.artifact.sha256,
      artifactSizeBytes: download.bytes,
      backupBasename: path.basename(backupDir),
      createdAt: nowIso,
      gameId: initial.pack.gameId,
      libraryKey: rootState.libraryKey,
      manifestSha256: staged.manifest.manifestSha256,
      oldPackId: initial.pack.packId,
      oldFingerprint: initial.fingerprint,
      packBasename: path.basename(finalDir),
      phase: "prepared",
      provenanceCreated: false,
      schemaVersion: UPDATE_JOURNAL_SCHEMA_VERSION,
      stagingBasename: path.basename(stagingDir),
      targetPackId,
      targetReceiptPreexisting: existingReceipt.ok,
      transactionId,
      updatedAt: nowIso,
      weekId: initial.pack.weekId,
    }, { nowIso, atomicWriteImpl: options.atomicWriteImpl });

    options.onPhase?.("Instalando actualización…");
    await fsp.rename(finalDir, backupDir);
    journal = await writeJournal(config, journal, { patch: { phase: "old-backed-up" }, atomicWriteImpl: options.atomicWriteImpl });
    await fsp.rename(stagingDir, finalDir);
    stagingDir = null;
    journal = await writeJournal(config, journal, { patch: { phase: "target-installed" }, atomicWriteImpl: options.atomicWriteImpl });
    const finalTarget = await readInstalledIdentity(finalDir, {
      gameId: initial.pack.gameId,
      packId: targetPackId,
      weekId: initial.pack.weekId,
    });
    if (finalTarget.manifest.manifestSha256 !== staged.manifest.manifestSha256) {
      throw updateError("revision_conflict", "El target final no coincide con el staging verificado.");
    }
    if (!existingReceipt.ok) {
      await (options.writePackProvenanceReceiptImpl || writePackProvenanceReceipt)(config, {
        artifactSha256: descriptorResult.descriptor.artifact.sha256,
        artifactSizeBytes: download.bytes,
        competitionManifestSha256: finalTarget.manifest.manifestSha256,
        importedAt: nowIso,
        packId: targetPackId,
      });
      journal = await writeJournal(config, journal, {
        patch: { phase: "provenance-written", provenanceCreated: true },
        atomicWriteImpl: options.atomicWriteImpl,
      });
    }
    await assertCommittedTarget(config, journal, finalDir);
    journal = await writeJournal(config, journal, { patch: { phase: "core-committed" }, atomicWriteImpl: options.atomicWriteImpl });

    try {
      await options.onBookkeeping?.(journal, finalTarget.pack);
    } catch (error) {
      await assertCommittedTarget(config, journal, finalDir);
      journal = await writeJournal(config, journal, { patch: { phase: "post-commit-pending" }, atomicWriteImpl: options.atomicWriteImpl });
      return { journal, pack: finalTarget.pack, packDir: finalDir, status: "updated", warnings: [error.message] };
    }
    const backup = await readInstalledIdentity(backupDir, { packId: journal.oldPackId });
    if (backup.fingerprint !== journal.oldFingerprint) throw updateError("revision_conflict", "El respaldo ha cambiado.");
    await assertCommittedTarget(config, journal, finalDir);
    await safeRemoveTransactionDir(rootState, backupDir, UPDATE_BACKUP_PREFIX, initial.pack.packId);
    await removeJournal(config, transactionId);
    return { pack: finalTarget.pack, packDir: finalDir, status: "updated", warnings: staged.warnings || [] };
  } catch (error) {
    const recovery = journal
      ? await recoverOnePackUpdate(config, journal, { onBookkeeping: options.onBookkeeping }).catch(() => null)
      : null;
    if (recovery?.status === "target-converged") {
      return {
        pack: recovery.pack,
        packDir: old.packDir,
        status: "updated",
        warnings: ["La actualización se completó durante la recuperación local."],
      };
    }
    if (!journal && stagedManifest && stagingDir && rootState) {
      // Only dispose of our own completed staging copy, never a pre-existing collision.
      const staged = await readInstalledIdentity(stagingDir, { packId: targetPackId }).catch(() => null);
      if (staged?.manifest.manifestSha256 === stagedManifest) {
        await safeRemoveTransactionDir(rootState, stagingDir, UPDATE_STAGING_PREFIX, targetPackId).catch(() => null);
      }
    }
    return { diagnosticCode: error?.code || error?.name || "Error", status: classifyUpdateFailure(error) };
  } finally {
    await (options.cleanupDownloadedArtifactImpl || cleanupDownloadedArtifact)(download);
  }
}

module.exports = {
  JOURNAL_PHASES,
  RemotePackUpdateError,
  UPDATE_BACKUP_PREFIX,
  UPDATE_JOURNAL_SCHEMA_VERSION,
  UPDATE_STAGING_PREFIX,
  classifyUpdateFailure,
  executeRemotePackUpdate,
  hasPendingPackUpdate,
  journalDirectory,
  journalPath,
  recoverOnePackUpdate,
  recoverPackUpdates,
  validateJournal,
};
