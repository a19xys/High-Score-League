const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { setPackDirectory } = require("./pack-directory");
const { loadPackFromDir } = require("./pack");
const { scanPackLibrary } = require("./pack-library");
const { writeCompetitionManifest } = require("./competition-manifest");
const { deriveCompetitionAccess } = require("./competition-access");
const { derivePackRevisionStatus } = require("./pack-revision-status");
const { readPackProvenanceReceipt } = require("./pack-provenance");
const { stagePackZipForUpdate } = require("./pack-importer");
const { executeRemotePackUpdate } = require("./remote-pack-update");
const { getRepoPluginDir } = require("./product-plugin");
const { getProductRuntime } = require("./product-runtime");
const { verifyProductIntegrityRoot } = require("./product-runtime-integrity");
const { launch } = require("./attempt/store.cjs");

function packagedRevisionFixture() {
  const artifactPath = process.env.HSL_PACK_REVISION_QA_ARTIFACT;
  const artifactSizeBytes = Number(process.env.HSL_PACK_REVISION_QA_SIZE);
  const artifactSha256 = process.env.HSL_PACK_REVISION_QA_SHA256;
  const competitionManifestSha256 = process.env.HSL_PACK_REVISION_QA_MANIFEST_SHA256;
  const targetPackId = process.env.HSL_PACK_REVISION_QA_PACK_ID;
  if (!artifactPath || !Number.isSafeInteger(artifactSizeBytes) || artifactSizeBytes <= 0
      || !/^[0-9a-f]{64}$/.test(artifactSha256 || "")
      || !/^[0-9a-f]{64}$/.test(competitionManifestSha256 || "")
      || !/^[a-z0-9][a-z0-9_-]{0,127}$/.test(targetPackId || "")) {
    throw new Error("La fixture empaquetada de revisión no está configurada correctamente.");
  }
  return {
    artifactPath: path.resolve(artifactPath),
    artifactSha256,
    artifactSizeBytes,
    competitionManifestSha256,
    targetPackId,
  };
}

function readyLocalRevision(revision) {
  return deriveCompetitionAccess({
    local: {
      canPractice: true,
      canSubmitLocally: true,
      captureReady: true,
      hasCompetitionScope: true,
      hasWeek: true,
      protectedCompetitionReady: true,
      revisionManaged: true,
      revisionStatus: revision.status,
    },
    membership: { canSubmit: true, status: "member" },
    session: { hasSession: true, remoteUsable: true, requiresLogin: false, userId: "packaged-qa-player" },
    week: { publicState: "active" },
  });
}

async function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  await new Promise((resolve, reject) => {
    fs.createReadStream(filePath)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", resolve)
      .on("error", reject);
  });
  return hash.digest("hex");
}

async function runPackagedRevisionQa(config, runRoot) {
  const fixture = packagedRevisionFixture();
  const stat = await fsp.stat(fixture.artifactPath);
  if (!stat.isFile() || stat.size !== fixture.artifactSizeBytes
      || await sha256File(fixture.artifactPath) !== fixture.artifactSha256) {
    throw new Error("El artifact de revisión empaquetado no conserva size/SHA esperados.");
  }
  const revisionRoot = path.join(runRoot, "pack-revision");
  const sourceDir = path.join(revisionRoot, "target-source");
  const libraryRoot = path.join(revisionRoot, "library");
  const finalDir = path.join(libraryRoot, "Installed Game");
  const qaConfig = { ...config, userDataDir: path.join(revisionRoot, "user-data") };
  await fsp.mkdir(libraryRoot, { recursive: true });
  const stagedSource = await stagePackZipForUpdate(fixture.artifactPath, sourceDir, {
    expectedPackId: fixture.targetPackId,
  });
  if (stagedSource.manifest.manifestSha256 !== fixture.competitionManifestSha256) {
    throw new Error("El manifest del target empaquetado no coincide con la fixture declarada.");
  }
  // The positive update always starts from a synthetic managed revision.
  const oldPackId = "packaged-revision-previous";
  await fsp.cp(sourceDir, finalDir, { recursive: true, errorOnExist: true, force: false });
  const oldJsonPath = path.join(finalDir, "pack.json");
  const oldJson = JSON.parse(await fsp.readFile(oldJsonPath, "utf8"));
  oldJson.packId = oldPackId;
  await setPackDirectory(qaConfig, libraryRoot);
  await fsp.unlink(path.join(finalDir, "competition-manifest.json"));
  await fsp.writeFile(oldJsonPath, JSON.stringify({ ...oldJson, packVersion: 1 }));
  const rejected = loadPackFromDir(finalDir);
  if (rejected.code !== "unsupported_pack_version") throw new Error("El producto empaquetado no rechazó el formato 1.");

  const practice = structuredClone(oldJson);
  delete practice.mame.profiles.competition.integrity;
  delete practice.capture.automatic;
  const practiceBytes = JSON.stringify(practice);
  await fsp.writeFile(oldJsonPath, practiceBytes);
  const local = loadPackFromDir(finalDir);
  if (!local.loaded || local.errors?.length) throw new Error("Fixture de Practice no válida.");
  let descriptorRequests = 0;
  const blocked = await executeRemotePackUpdate({
    config: qaConfig,
    oldPack: { gameId: local.pack.gameId, packDir: finalDir, packId: oldPackId, weekId: local.pack.weekId },
    requestPackDescriptorImpl: async () => { descriptorRequests += 1; throw new Error("Solicitud inesperada."); },
    targetPackId: fixture.targetPackId,
  });
  if (blocked.status !== "clean-install-required" || descriptorRequests !== 0
      || await fsp.readFile(oldJsonPath, "utf8") !== practiceBytes) {
    throw new Error("La revisión de Practice no quedó protegida frente a la actualización automática.");
  }

  await fsp.writeFile(oldJsonPath, `${JSON.stringify(oldJson, null, 2)}\n`, "utf8");
  const loadedOld = loadPackFromDir(finalDir);
  if (!loadedOld.loaded || loadedOld.errors?.length > 0) throw new Error("No se pudo preparar la revisión old de QA.");
  await writeCompetitionManifest(loadedOld.pack);

  const before = await scanPackLibrary(qaConfig);
  const oldRevision = derivePackRevisionStatus({
    authorityConfirmed: true,
    capability: { publishedPackId: fixture.targetPackId },
    localPackId: oldPackId,
    installationVerified: Boolean(before.packs[0]?.verifiedManifestSha256),
    revisionManaged: true,
  });
  const oldAccess = readyLocalRevision(oldRevision);
  if (before.packs.length !== 1 || oldRevision.status !== "outdated"
      || oldAccess.canPractice !== true || oldAccess.canPlayCompetition !== false) {
    throw new Error("La QA empaquetada no reprodujo old instalado → update disponible.");
  }

  let bookkeepingRuns = 0;
  const updated = await executeRemotePackUpdate({
    cleanupDownloadedArtifactImpl: async () => {},
    config: qaConfig,
    downloadPackArtifactImpl: async () => ({
      bytes: fixture.artifactSizeBytes,
      filePath: fixture.artifactPath,
      tempDir: null,
    }),
    ensureFreshCapability: async () => ({ ok: true, capability: { currentConclusive: true, publishedPackId: fixture.targetPackId } }),
    isOperationBlocked: async () => false,
    oldPack: {
      gameId: loadedOld.pack.gameId,
      packDir: finalDir,
      packId: oldPackId,
      weekId: loadedOld.pack.weekId,
    },
    onBookkeeping: async () => { bookkeepingRuns += 1; },
    requestPackDescriptorImpl: async () => ({
      status: "ready",
      descriptor: {
        artifact: { sha256: fixture.artifactSha256, sizeBytes: fixture.artifactSizeBytes },
        packId: fixture.targetPackId,
        version: 1,
      },
    }),
    targetPackId: fixture.targetPackId,
  });
  if (updated.status !== "updated" || path.resolve(updated.packDir) !== path.resolve(finalDir)) {
    throw new Error("El replacement empaquetado no conservó el final packDir.");
  }
  const after = await scanPackLibrary(qaConfig);
  const installed = after.packs[0];
  const receipt = readPackProvenanceReceipt(qaConfig, fixture.targetPackId, {
    artifactSha256: fixture.artifactSha256,
    artifactSizeBytes: fixture.artifactSizeBytes,
    competitionManifestSha256: fixture.competitionManifestSha256,
  });
  const currentRevision = derivePackRevisionStatus({
    authorityConfirmed: true,
    capability: { publishedPackId: fixture.targetPackId },
    localPackId: installed?.packId,
    installationVerified: installed?.verifiedManifestSha256 === fixture.competitionManifestSha256,
    provenanceVerified: receipt.ok,
    revisionManaged: true,
  });
  const currentAccess = readyLocalRevision(currentRevision);
  if (after.packs.length !== 1 || installed?.packId !== fixture.targetPackId || !receipt.ok
      || currentRevision.status !== "current" || currentAccess.canPractice !== true
      || currentAccess.canPlayCompetition !== true || bookkeepingRuns !== 1) {
    throw new Error("La QA empaquetada no convergió a target único, verificado y competitivo.");
  }
  return {
    artifactSha256: fixture.artifactSha256,
    artifactSizeBytes: fixture.artifactSizeBytes,
    bookkeepingRuns,
    rejectedVersion: rejected.code,
    practiceOnlyUpdate: blocked.status,
    practiceOnlyDescriptorRequests: descriptorRequests,
    competitionManifestSha256: receipt.receipt.competitionManifestSha256,
    competitionAfter: currentAccess.canPlayCompetition,
    competitionBefore: oldAccess.canPlayCompetition,
    exactProductionArtifact: fixture.targetPackId === "space-invaders-s1-w1-r2"
      && fixture.artifactSizeBytes === 37130293
      && fixture.artifactSha256 === "181e0f344087f3511d4826b93b9ed45510b205eccdb014370042b42b1de3cb69"
      && fixture.competitionManifestSha256 === "782a2ca4b8a818dd44ec6279951022c9e6c804b5e7051877d6a762753bd02d53",
    finalPackDirPreserved: path.resolve(updated.packDir) === path.resolve(finalDir),
    oldPackId,
    oldRevisionStatus: oldRevision.status,
    ok: true,
    practiceAfter: currentAccess.canPractice,
    practiceBefore: oldAccess.canPractice,
    provenanceVerified: receipt.ok,
    targetPackId: fixture.targetPackId,
    targetRevisionStatus: currentRevision.status,
    uniqueVisibleTarget: after.packs.length === 1 && installed?.packId === fixture.targetPackId,
  };
}

async function runPackagedIntegrityQa(config, options = {}) {
  const productRuntime = options.productRuntime || getProductRuntime();
  if (productRuntime.isPackaged !== true || !productRuntime.appPath || !productRuntime.userDataDir) {
    throw new Error("La QA de integridad empaquetada requiere el contexto real de una app packaged.");
  }
  if (config.sharedMameRuntime?.source !== "bundled") {
    throw new Error("La QA de integridad empaquetada requiere el runtime MAME bundled.");
  }
  const runId = "packaged_integrity_qa";
  const runRoot = path.join(productRuntime.userDataDir, "packaged-integrity-qa", runId);
  const productRootPath = path.join(productRuntime.appPath, "product", "product-integrity-root.json");
  const pluginSourceDir = getRepoPluginDir(config.appDir, { productRuntime });
  const mameRuntimeRoot = config.sharedMameRuntime.runtimeRoot
    || path.dirname(config.sharedMameRuntime.mameExecutablePath);
  await fsp.mkdir(runRoot, {recursive:true});
  try {
    await verifyProductIntegrityRoot({runtimeRoot:mameRuntimeRoot, pluginRoot:pluginSourceDir, rootPath:productRootPath});
    const worker = launch(path.join(runRoot,"smoke.sqlite"),"smoke");
    try {
      const {value} = await worker.call('info');
      if(value.integrity !== 'ok') throw Error('SQLite integrity');
      return {ok:true,appPathContainsAsar:productRuntime.appPath.endsWith('.asar'),productRootResolved:true,
        sqlite:value.sqlite,revisionQa:await runPackagedRevisionQa(config,runRoot)};
    } finally {await worker.stop();}
  } finally {
    await fsp.rm(runRoot, { recursive: true, force: true });
  }
}

module.exports = { runPackagedIntegrityQa, runPackagedRevisionQa };
