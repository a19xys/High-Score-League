const fs = require("node:fs");
const path = require("node:path");
const { getRepoPluginDir } = require("./product-plugin");
const { isUnsafePackRelativePath } = require("./pack-contract");
const { sha256 } = require("./competition-manifest");
const { normalizeMameOptionToken, validatePackMameArguments } = require("./mame-arguments");
const { compareMameVersions } = require("./mame-version");
const {
  readPackProvenanceReceipt,
  remoteVerifiedProvenance,
} = require("./pack-provenance");
const { getProductRuntime } = require("./product-runtime");
const {
  PRODUCT_INTEGRITY_ROOT_FILENAME,
  PRODUCT_PLUGIN_INTEGRITY_FILENAME,
  PRODUCT_RUNTIME_INTEGRITY_FILENAME,
  readPluginVersion,
} = require("./product-runtime-integrity");

const DEFAULT_PLUGIN_NAME = "hsl-score";

function isSafePluginName(value) {
  return typeof value === "string" && /^[A-Za-z0-9._-]+$/.test(value);
}

function pathInside(childPath, rootPath) {
  if (!childPath || !rootPath) {
    return false;
  }

  const relative = path.relative(path.resolve(rootPath), path.resolve(childPath));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function getCaptureContract(config = {}) {
  return config.pack?.contract?.capture || {};
}

function resolveAdapterPath(config = {}) {
  const capture = getCaptureContract(config);
  const adapter = capture.adapter;
  const packRoot = config.pack?.packRoot || config.packRoot;

  if (!adapter || !packRoot) {
    return capture.adapterPath || null;
  }

  return capture.adapterPath || path.resolve(packRoot, adapter);
}

function resolveSelectedMameRuntimeRoot(config = {}) {
  const runtime = config.sharedMameRuntime || {};

  if (typeof runtime.runtimeRoot === "string" && runtime.runtimeRoot.trim()) {
    return runtime.runtimeRoot.trim();
  }

  if (typeof runtime.mameExecutablePath === "string" && runtime.mameExecutablePath.trim()) {
    return path.dirname(runtime.mameExecutablePath.trim());
  }

  return null;
}

function readManifestSha256(packRoot) {
  try {
    return sha256(fs.readFileSync(path.join(packRoot, "competition-manifest.json")));
  } catch {
    return null;
  }
}

function resolveCompetitionProvenance(config, pack, manifestSha256, options = {}) {
  const receipt = readPackProvenanceReceipt(config, pack?.packId, {
    competitionManifestSha256: manifestSha256,
  });
  return {
    errors: receipt.errors,
    mode: receipt.ok ? "remote_verified" : "unverified",
    ok: receipt.ok,
    provenance: receipt.ok ? remoteVerifiedProvenance(receipt.receipt) : null,
    receiptPath: receipt.receiptPath,
  };
}

function getV2CaptureReadiness(config = {}, options = {}) {
  const errors = [];
  const warnings = [];
  const capture = getCaptureContract(config);
  const packRoot = config.pack?.packRoot || config.packRoot;
  const pluginName = capture.pluginName || DEFAULT_PLUGIN_NAME;
  const adapterPath = resolveAdapterPath(config);
  const sourceDir = options.sourceDir || getRepoPluginDir(config.appDir);

  if (config.pack?.packVersion !== 2 || config.pack.contract?.version !== 2 || config.pack.errors?.length) {
    errors.push("El cargador competitivo aislado solo aplica a packVersion 2.");
  }

  if (capture.mode !== "plugin") {
    errors.push("capture.mode debe ser plugin para competicion v2.");
  }

  if (!isSafePluginName(pluginName)) {
    errors.push("capture.pluginName contiene caracteres no permitidos.");
  } else if (pluginName !== DEFAULT_PLUGIN_NAME) {
    errors.push(`capture.pluginName debe ser ${DEFAULT_PLUGIN_NAME} en esta version.`);
  }

  if (!capture.adapter) {
    errors.push("capture.adapter no definido.");
  } else if (isUnsafePackRelativePath(capture.adapter)) {
    errors.push("capture.adapter debe ser una ruta relativa segura dentro del pack.");
  }

  if (!packRoot) {
    errors.push("No se pudo resolver la carpeta raiz del pack.");
  }

  if (adapterPath && packRoot && !pathInside(adapterPath, packRoot)) {
    errors.push("capture.adapter resuelve fuera de la carpeta del pack.");
  }

  if (!adapterPath) {
    errors.push("No se pudo resolver capture.adapter.");
  } else if (!fs.existsSync(adapterPath) || !fs.statSync(adapterPath).isFile()) {
    errors.push("capture.adapter no existe o no es un archivo.");
  }

  if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
    errors.push("No se encontro el plugin HSL controlado por la app.");
  }

  return {
    adapter: capture.adapter || null,
    adapterPath,
    errors,
    ok: errors.length === 0,
    pluginName,
    sourceDir,
    warnings,
  };
}

function getV2CompetitionReadiness(config = {}, options = {}) {
  const captureReadiness = getV2CaptureReadiness(config, options);
  const errors = [...captureReadiness.errors];
  const integrity = config.pack?.contract?.mame?.profiles?.competition?.integrity || null;
  let pluginVersion = null;

  try {
    pluginVersion = readPluginVersion(captureReadiness.sourceDir);
    if (pluginVersion !== "0.4.0") errors.push(`Competicion protegida requiere hsl-score 0.4.0 exacto; se encontro ${pluginVersion}.`);
  } catch (error) {
    errors.push(`No se pudo acreditar la version del plugin HSL: ${error.message}`);
  }

  if (!integrity || integrity.version !== 1) {
    errors.push("Este pack no esta preparado para Competicion protegida: falta integrity v1.");
  } else {
    const automatic = config.pack?.contract?.capture?.automatic;
    if (!automatic || automatic.version !== 1 || !automatic.strategy) {
      errors.push("Este pack no declara una estrategia de captura automatica compatible con Competicion protegida.");
    }
    for (const mode of ["practice", "competition"]) {
      const profileArgs = config.pack?.contract?.mame?.profiles?.[mode]?.launchArgs || [];
      if (profileArgs.some((token) => ["video", "bgfxscreenchains"].includes(normalizeMameOptionToken(token)))) {
        errors.push("Los ajustes visuales compartidos deben declararse en mame.launchArgs para que Práctica y Competición usen la misma presentación.");
      }
    }
    if (config.sharedMameRuntime?.version) {
      try {
        if (compareMameVersions(config.sharedMameRuntime.version, integrity.mameVersion) !== 0) {
          errors.push(`Competicion protegida requiere MAME ${integrity.mameVersion} exacto; se encontro ${config.sharedMameRuntime.version}.`);
        }
      } catch {
        errors.push("No se pudo interpretar la version MAME requerida o configurada para Competicion protegida.");
      }
    }
    let commonArgs = [];
    for (const [args, label] of [
      [config.pack?.contract?.mame?.launchArgs, "mame.launchArgs"],
      [config.pack?.contract?.mame?.profiles?.competition?.launchArgs, "mame.profiles.competition.launchArgs"],
    ]) {
      try {
        const validated = validatePackMameArguments(args, label, { mode: "competition" });
        if (label === "mame.launchArgs") commonArgs = validated;
      }
      catch (error) { errors.push(error.message); }
    }
    const visualCounts = { "-video": 0, "-bgfx_screen_chains": 0 };
    for (const token of commonArgs) if (Object.hasOwn(visualCounts, token)) visualCounts[token] += 1;
    if (visualCounts["-video"] !== 1 || visualCounts["-bgfx_screen_chains"] !== 1) {
      errors.push("Competicion protegida requiere exactamente un -video bgfx y un -bgfx_screen_chains seguro en mame.launchArgs.");
    }

    const mame = config.pack?.contract?.mame || {};
    const competitionSeed = mame.profiles?.competition?.cfgDir;
    const practiceCfg = mame.profiles?.practice?.cfgDir || mame.cfgDir;
    if (competitionSeed && practiceCfg && path.resolve(competitionSeed).toLowerCase() === path.resolve(practiceCfg).toLowerCase()) {
      errors.push("El cfg seed de Competicion no puede ser la misma carpeta mutable usada por Practica.");
    }

    const manifestSha256 = readManifestSha256(config.pack?.packRoot || config.packRoot);
    if (!manifestSha256) errors.push("No se encontro competition-manifest.json para Competicion protegida.");
    const provenance = manifestSha256
      ? resolveCompetitionProvenance(config, config.pack, manifestSha256, options)
      : { errors: [], mode: "unverified", ok: false, provenance: null, receiptPath: null };
    if (!provenance.ok) errors.push(...provenance.errors);
    if (config.sharedMameRuntime?.source !== "bundled") {
      errors.push("Para competir usa el MAME incluido con el launcher.");
    }
    if (config.sharedMameRuntime?.source === "bundled") {
      if (!fs.existsSync(path.join(resolveSelectedMameRuntimeRoot(config) || "", PRODUCT_RUNTIME_INTEGRITY_FILENAME))) {
        errors.push("El runtime MAME bundled no contiene su manifest de bytes criticos.");
      }
      if (!fs.existsSync(path.join(captureReadiness.sourceDir, PRODUCT_PLUGIN_INTEGRITY_FILENAME))) {
        errors.push("El plugin HSL bundled no contiene su manifest de bytes criticos.");
      }
      const productRuntime = options.productRuntime || getProductRuntime();
      const rootPath = options.productRootPath || (productRuntime.appPath
        ? path.join(productRuntime.appPath, "product", PRODUCT_INTEGRITY_ROOT_FILENAME)
        : null);
      if (!rootPath || !fs.existsSync(rootPath)) errors.push("La build no contiene la raiz app-controlled de integridad de producto.");
    }
    return {
      ...captureReadiness,
      automatic,
      errors,
      integrity,
      manifestSha256,
      ok: errors.length === 0,
      pluginVersion,
      provenance,
    };
  }

  return {
    ...captureReadiness,
    errors,
    ok: errors.length === 0,
    integrity,
    pluginVersion,
  };
}

module.exports={getV2CaptureReadiness,getV2CompetitionReadiness,resolveSelectedMameRuntimeRoot};
