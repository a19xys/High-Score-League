const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { getGameByRom } = require("./games");
const { artworkDefaults, validatePackMameArguments } = require("./mame-arguments");
const {
  buildMameMutableArgs,
  ensureMameStateDirectories,
  pathIsInside,
  resolveMameState,
} = require("./mame-runtime-state");
const { isMameVersionCompatible } = require("./mame-version");
const DEFAULT_LAUNCH_ARGS = ["-skip_gameinfo"];
const MODES = new Set(["practice"]);
const OUTPUT_TAIL_LIMIT = 200;

function assertSharedMameRuntimeConfig(config) {
  const runtime = config?.sharedMameRuntime;

  if (!runtime?.configured) {
    throw new Error("Runtime MAME compartido no configurado.");
  }

  if (!runtime.available) {
    throw new Error("No se encontro mame.exe en el runtime compartido.");
  }

  if (typeof runtime.mameExecutablePath !== "string" || runtime.mameExecutablePath.trim() === "") {
    throw new Error("Runtime MAME compartido no configurado.");
  }

  const minimumVersion = config.pack?.contract?.runtime?.minVersion;
  if (minimumVersion && runtime.version && !isMameVersionCompatible(runtime.version, minimumVersion)) {
    throw new Error(`MAME ${runtime.version} no cumple runtime.minVersion ${minimumVersion}.`);
  }
}

function resolveLaunchRom(rom) {
  const game = getGameByRom(rom);

  if (!game) {
    throw new Error(`ROM no soportada: ${rom || "sin rom"}`);
  }

  return {
    game,
    rom: game.launcher?.rom || game.primaryRom || String(rom).trim(),
  };
}

function validateLaunchArgs(launchArgs, label = "mame.launchArgs", mode = null) {
  return validatePackMameArguments(launchArgs, label, mode ? { mode } : {});
}

function getPackV2ModeProfile(config, mode) {
  return config.pack?.contract?.mame?.profiles?.[mode] || {};
}

function uniquePathList(entries) {
  const seen = new Set();
  const result = [];

  for (const entry of entries) {
    if (!entry) {
      continue;
    }

    const key = String(entry).trim().replace(/[\\/]+$/, "").toLowerCase();

    if (!key || seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(entry);
  }

  return result;
}

function getArgValue(args, option) {
  const index = args.lastIndexOf(option);

  return index >= 0 ? args[index + 1] || null : null;
}

function hasArg(args, option) {
  return args.includes(option);
}

function usesBgfx(args) {
  return args.some((value, index) => (
    value === "-bgfx_screen_chains" ||
    value === "-bgfx_path" ||
    value.startsWith("-bgfx_") ||
    (value === "-video" && args[index + 1] === "bgfx")
  ));
}

function addPackV2ResourceArgs(args, config, mode, mameRoot) {
  const mame = config.pack?.contract?.mame || {};
  const profile = getPackV2ModeProfile(config, mode);

  if (!mame.romDir) {
    throw new Error("pack.json v2 debe incluir mame.romPath para lanzar MAME.");
  }

  args.push("-rompath", mame.romDir);

  if (mame.artworkDir || mameRoot) {
    const artpath = uniquePathList([mame.artworkDir, mameRoot ? path.join(mameRoot, "artwork") : null]).join(path.delimiter);
    args.push("-artpath", artpath);
  }

  if (mame.sampleDir || mameRoot) {
    const samplepath = uniquePathList([mame.sampleDir, mameRoot ? path.join(mameRoot, "samples") : null]).join(path.delimiter);
    args.push("-samplepath", samplepath);
  }

  args.push(...validateLaunchArgs(mame.launchArgs, "mame.launchArgs", mode));
  args.push(...validateLaunchArgs(profile.launchArgs, `mame.profiles.${mode}.launchArgs`, mode));

  if (mameRoot) {
    args.push(
      "-bgfx_path", path.join(mameRoot, "bgfx"),
      "-hlslpath", path.join(mameRoot, "hlsl"),
      "-hashpath", path.join(mameRoot, "hash"),
      "-languagepath", path.join(mameRoot, "language"),
      "-fontpath", mameRoot,
    );
    args.push("-ctrlrpath", path.join(mameRoot, "ctrlr"));
  }
}

function addDefaultLaunchArgs(args) {
  for (const value of DEFAULT_LAUNCH_ARGS) {
    if (!args.includes(value)) {
      args.push(value);
    }
  }
}

function buildMameArgs(config, rom, mode) {
  if (mode === "competition") throw new Error("Competición requiere una autorización por intento desde Jugar.");
  if (!MODES.has(mode)) throw new Error("Modo de MAME desconocido: " + mode);
  if (config.pack?.packVersion !== 2 || config.pack.contract?.version !== 2 ||
      config.pack.errors?.length || config.packErrors?.length) {
    throw new Error(config.packErrors?.[0] || "Se requiere un pack válido de formato 2.");
  }
  assertSharedMameRuntimeConfig(config);

  const launch = resolveLaunchRom(rom);
  const args = [launch.rom];
  const command = config.sharedMameRuntime.mameExecutablePath.trim();
  const mameRoot = config.sharedMameRuntime.runtimeRoot || path.dirname(command);
  const mutableDirectories = resolveMameState(config);
  const mame = config.pack?.contract?.mame || {};
  const profile = getPackV2ModeProfile(config, mode);
  const cfgDirectory = profile.cfgDir || mame.cfgDir || mutableDirectories.cfg;

  addDefaultLaunchArgs(args);
  addPackV2ResourceArgs(args, config, mode, mameRoot);
  args.push(...artworkDefaults(config.pack, launch.rom, args));
  args.push(...buildMameMutableArgs(mutableDirectories, cfgDirectory));

  args.push("-noplugins");
  const effectiveMutableDirectories = { ...mutableDirectories, cfg: cfgDirectory };
  for (const [name, directory] of Object.entries(effectiveMutableDirectories)) {
    if (pathIsInside(directory, mameRoot)) {
      throw new Error(`La ruta mutable MAME ${name} no puede estar dentro del runtime instalado.`);
    }
  }
  return {
    args,
    command,
    cwd: mutableDirectories.home,
    game: launch.game,
    mameRoot,
    mode,
    mutableDirectories: effectiveMutableDirectories,
    rom: launch.rom,
    runtime: config.sharedMameRuntime.source || "external/dev",
  };
}


function printLaunchSummary(launch) {
  console.log("");
  console.log("Lanzando MAME");
  console.log("=============");
  console.log(`Modo: ${launch.mode}`);
  console.log(`ROM: ${launch.rom}`);

  console.log("Plugins: desactivados para práctica");
  console.log(`Ejecutable: ${launch.command}`);
  console.log(`Working dir: ${launch.cwd}`);
  console.log(`Args: ${launch.args.join(" ")}`);

  const artpath = getArgValue(launch.args, "-artpath");
  const bgfxPath = getArgValue(launch.args, "-bgfx_path");

  if (artpath) {
    console.log(`Artpath: ${artpath}`);
  }

  if (bgfxPath) {
    console.log(`BGFX path: ${bgfxPath}`);
  }

  if (["bundled", "external/dev"].includes(launch.runtime)) {
    console.log(`Runtime: ${launch.runtime === "bundled" ? "MAME bundled" : "MAME externo de desarrollo"}`);
  }

  console.log("");
}

function assertLaunchResources(config, launch) {
  if (!["bundled", "external/dev"].includes(launch.runtime)) {
    throw new Error("Runtime MAME compartido no reconocido.");
  }

  const romDir = config.pack?.contract?.mame?.romDir;
  const romPath = romDir && launch.rom ? path.join(romDir, `${launch.rom}.zip`) : null;

  if (!romDir || !fs.existsSync(romDir) || !fs.statSync(romDir).isDirectory()) {
    throw new Error("No encuentro el directorio de ROMs del pack v2.");
  }

  if (!romPath || !fs.existsSync(romPath) || !fs.statSync(romPath).isFile()) {
    throw new Error(`Falta la ROM necesaria: ${config.pack?.contract?.mame?.romPath || "roms"}/${launch.rom}.zip.`);
  }

}

function attachProcessLifecycle(child, lifecycle, resolve, reject, resultFactory) {
  let spawned = false;
  let settled = false;
  let spawnHook = Promise.resolve();

  child.on("spawn", () => {
    spawned = true;
    spawnHook = Promise.resolve(lifecycle?.onSpawn?.()).catch(() => {});
  });
  child.on("error", (error) => {
    if (spawned || settled) return;
    settled = true;
    reject(error);
  });
  child.on("close", async (code) => {
    if (settled) return;
    settled = true;
    await spawnHook;
    if (spawned) {
      try {
        await lifecycle?.onClose?.(code ?? 1);
      } catch {}
    }
    resolve(resultFactory(code ?? 1));
  });
}

function spawnOptionsForLaunch(launch, stdio) {
  const options = { cwd: launch.cwd, stdio };
  const overrides = launch.environmentOverrides || {};
  if (Object.keys(overrides).length > 0) options.env = { ...process.env, ...overrides };
  return options;
}

async function launchMame(config, rom, mode, spawnImpl = spawn, lifecycle = null) {
  const launch = buildMameArgs(config, rom, mode);
  assertLaunchResources(config, launch);
  ensureMameStateDirectories(launch.mutableDirectories);
  printLaunchSummary(launch);

  return new Promise((resolve, reject) => {
    const child = spawnImpl(launch.command, launch.args, spawnOptionsForLaunch(launch, "inherit"));

    attachProcessLifecycle(child, lifecycle, resolve, reject, (code) => code);
  });
}

async function launchMameDetailed(config, rom, mode, spawnImpl = spawn, lifecycle = null) {
  const launch = buildMameArgs(config, rom, mode);
  assertLaunchResources(config, launch);
  ensureMameStateDirectories(launch.mutableDirectories);
  printLaunchSummary(launch);

  return new Promise((resolve, reject) => {
    const stdoutLines = [];
    const stderrLines = [];
    // In a Windows GUI, inherited console handles open a terminal. windowsHide
    // can hide MAME's own window too. Drain both pipes instead.
    const child = spawnImpl(launch.command, launch.args, spawnOptionsForLaunch(launch, ["ignore", "pipe", "pipe"]));

    const collect = (target) => (chunk) => {
      const lines = String(chunk).split(/\r?\n/).filter((line) => line.trim() !== "");
      for (const line of lines) target.push(line.slice(-2048));
      if (target.length > OUTPUT_TAIL_LIMIT) target.splice(0, target.length - OUTPUT_TAIL_LIMIT);
    };

    if (child.stdout?.on) {
      child.stdout.on("data", collect(stdoutLines));
    }

    if (child.stderr?.on) {
      child.stderr.on("data", collect(stderrLines));
    }

    attachProcessLifecycle(child, lifecycle, resolve, reject, (code) => ({
      exitCode: code ?? 1,
      launch,
      stderrLines,
      stdoutLines,
    }));
  });
}

module.exports = {
  DEFAULT_LAUNCH_ARGS,
  buildMameArgs,
  launchMameDetailed,
  launchMame,
  printLaunchSummary,
};
