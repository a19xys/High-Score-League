const test = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  getPackProvenanceReceiptPath,
  remoteVerifiedProvenance,
  readPackProvenanceReceipt,
  validatePackProvenanceReceipt,
  writePackProvenanceReceipt,
} = require("../src/pack-provenance");
const { persistRemoteImportProvenance } = require("../src/remote-pack-import");

const PACK_ID = "space-invaders-s1-w1-r1";
const LEGACY_PACK_ID = "space-invaders-legacy-r1";
const ARTIFACT_SHA = "a".repeat(64);
const MANIFEST_SHA = "b".repeat(64);

async function withTempDir(fn) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "hsl-provenance-"));
  try { return await fn(dir); }
  finally { await fsp.rm(dir, { recursive: true, force: true }); }
}

test("remote provenance receipt is atomic, closed and bound to pack plus manifest", async () => {
  await withTempDir(async (userDataDir) => {
    const config = { userDataDir };
    const written = await writePackProvenanceReceipt(config, {
      artifactSha256: ARTIFACT_SHA,
      artifactSizeBytes: 1234,
      competitionManifestSha256: MANIFEST_SHA,
      importedAt: "2026-08-21T10:00:00.000Z",
      packId: PACK_ID,
    });
    assert.equal(written.receipt.version, 1);
    assert.equal(written.receiptPath.includes(PACK_ID), false);
    assert.equal(readPackProvenanceReceipt(config, PACK_ID, {
      competitionManifestSha256: MANIFEST_SHA,
    }).ok, true);
    const changedManifest = readPackProvenanceReceipt(config, PACK_ID, {
      competitionManifestSha256: "c".repeat(64),
    });
    assert.equal(changedManifest.ok, false);
    assert.match(changedManifest.errors.join(" "), /competitionManifestSha256/);
  });
});

test("receipt rejects malformed, wrong-pack and schema-extended values", () => {
  const valid = {
    version: 1,
    packId: PACK_ID,
    artifactSha256: ARTIFACT_SHA,
    artifactSizeBytes: 1234,
    competitionManifestSha256: MANIFEST_SHA,
    importedAt: "2026-08-21T10:00:00.000Z",
  };
  assert.deepEqual(validatePackProvenanceReceipt(valid, { packId: PACK_ID }).errors, []);
  for (const mutation of [
    { ...valid, packId: "other" },
    { ...valid, artifactSha256: "broken" },
    { ...valid, trusted: true },
  ]) {
    assert.ok(validatePackProvenanceReceipt(mutation, { packId: PACK_ID }).errors.length > 0);
  }
});

test("los recibos históricos nulos se leen sin reemitirlos ni convertirlos en acreditación", async () => {
  await withTempDir(async (userDataDir) => {
    const config = { userDataDir };
    const historical = { version: 1,
      artifactSha256: ARTIFACT_SHA,
      artifactSizeBytes: 1234,
      competitionManifestSha256: null,
      importedAt: "2026-08-25T10:00:00.000Z",
      packId: LEGACY_PACK_ID,
    };
    const file = getPackProvenanceReceiptPath(config, LEGACY_PACK_ID);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const original = JSON.stringify(historical);
    await fsp.writeFile(file, original);
    for (const digest of [null, undefined, [MANIFEST_SHA], "invalid"]) {
      const bad = { ...historical, competitionManifestSha256: digest };
      await assert.rejects(writePackProvenanceReceipt(config, bad), /manifiesto/);
      assert.throws(() => remoteVerifiedProvenance(bad), /manifiesto/);
    }
    assert.equal(await fsp.readFile(file, "utf8"), original);
    assert.equal(readPackProvenanceReceipt(config, LEGACY_PACK_ID, {
      competitionManifestSha256: null,
    }).ok, true);
    assert.equal(readPackProvenanceReceipt(config, LEGACY_PACK_ID, {
      competitionManifestSha256: MANIFEST_SHA,
    }).ok, false);
  });
});

test("verified remote install persists receipt; already-installed never grants it", async () => {
  const writes = [];
  const options = {
    config: { userDataDir: "fixture" },
    loadPackFromDirImpl: () => ({ loaded: true, errors: [], pack: { packId: PACK_ID } }),
    verifyCompetitionManifestImpl: async () => ({ manifestSha256: MANIFEST_SHA }),
    writePackProvenanceReceiptImpl: async (_config, value) => {
      writes.push(value);
      return { receipt: value, receiptPath: "receipt.json" };
    },
  };
  const descriptor = { packId: PACK_ID, artifact: { sha256: ARTIFACT_SHA, sizeBytes: 1234 } };
  const installed = await persistRemoteImportProvenance(
    options,
    descriptor,
    { bytes: 1234 },
    { ok: true, imported: true, alreadyInstalled: false, packDir: "installed-pack", competitionManifestSha256: MANIFEST_SHA },
  );
  assert.equal(installed.receipt.artifactSha256, ARTIFACT_SHA);
  assert.equal(writes.length, 1);

  const existing = await persistRemoteImportProvenance(
    options,
    descriptor,
    { bytes: 1234 },
    { ok: true, imported: false, alreadyInstalled: true, packDir: "installed-pack" },
  );
  assert.equal(existing, null);
  assert.equal(writes.length, 1);

  const installedPack = { ok: true, imported: true, packDir: "installed-pack", competitionManifestSha256: MANIFEST_SHA };
  await assert.rejects(persistRemoteImportProvenance({
    ...options,
    verifyCompetitionManifestImpl: async () => { throw Object.assign(new Error("missing manifest"), { code: "missing_manifest" }); },
  }, descriptor, { bytes: 1234 }, installedPack), { code: "missing_manifest" });
  await assert.rejects(persistRemoteImportProvenance(options, descriptor, { bytes: 1234 }, {
    ...installedPack, competitionManifestSha256: "c".repeat(64),
  }), { code: "verification_pending" });
  await assert.rejects(persistRemoteImportProvenance(options, descriptor, { bytes: 1233 }, installedPack),
    { code: "download_integrity_failed" });
  assert.equal(writes.length, 1);
});

test("manual importer modules do not own or create productive provenance", async () => {
  const [importer, service] = await Promise.all([
    fsp.readFile(path.join(__dirname, "..", "src", "pack-importer.js"), "utf8"),
    fsp.readFile(path.join(__dirname, "..", "gui", "launcher-service.js"), "utf8"),
  ]);
  assert.doesNotMatch(importer, /writePackProvenanceReceipt/);
  assert.doesNotMatch(service.match(/async function importPackFromZipForGui[\s\S]*?\n}/)?.[0] || "", /Provenance|receipt/);
  assert.doesNotMatch(service.match(/async function importPackFromFolderForGui[\s\S]*?\n}/)?.[0] || "", /Provenance|receipt/);
});
