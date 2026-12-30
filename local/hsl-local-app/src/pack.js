const fs = require("node:fs");
const path = require("node:path");
const { normalizePackContract } = require("./pack-contract");
const { loadPackMetadata } = require("./pack-metadata");

function getDefaultPackPath(appDir) {
  return path.join(path.resolve(appDir, ".."), "pack.json");
}

function validatePack(pack) {
  return normalizePackContract(pack).errors;
}

function loadPack(packPath) {
  if (!fs.existsSync(packPath)) {
    return {
      pack: null,
      packPath,
      errors: [],
      loaded: false,
    };
  }

  const raw = fs.readFileSync(packPath, "utf8");
  const pack = JSON.parse(raw);
  const packRoot = path.dirname(packPath);
  const contract = normalizePackContract(pack, {
    packPath,
    packRoot,
  });
  const errors = contract.errors;
  if (errors.length || !contract.normalized) {
    // A broken v2 can still have safe presentation metadata. Never recover
    // operational fields from a rejected contract, including v1.
    const preview = pack?.packVersion === 2 ? loadPackMetadata(packRoot) : null;
    return {
      loaded: true,
      code: contract.code || "invalid_pack",
      errors, packPath, warnings: preview?.warnings || [],
      pack: {
        packId: typeof pack?.packId === "string" ? pack.packId : null,
        packVersion: typeof pack?.packVersion === "number" ? pack.packVersion : null,
        packPath, packRoot, errors, contract: null,
        ...(preview ? { metadata: preview.metadata, metadataWarnings: preview.warnings } : {}),
      },
    };
  }
  const metadata = loadPackMetadata(packRoot);
  return {
    pack: {
      ...contract.normalized,
      title: typeof pack.title === "string" ? pack.title : null,
      errors,
      packPath,
      packRoot,
      metadata: metadata.metadata,
      metadataLoaded: metadata.loaded,
      metadataPath: metadata.metadataPath,
      metadataWarnings: metadata.warnings,
      warnings: [
        ...contract.warnings,
        ...metadata.warnings,
      ],
    },
    packPath,
    errors,
    loaded: true,
    metadata,
    warnings: [
      ...contract.warnings,
      ...metadata.warnings,
    ],
  };
}

function loadPackFromDir(packDir) {
  return loadPack(path.join(packDir, "pack.json"));
}

function loadDefaultPack(appDir, configuredPackPath) {
  const packPath = configuredPackPath
    ? path.resolve(appDir, configuredPackPath)
    : getDefaultPackPath(appDir);

  return loadPack(packPath);
}

module.exports = {
  getDefaultPackPath,
  loadDefaultPack,
  loadPack,
  loadPackFromDir,
  normalizePackContract,
  validatePack,
};
