const path = require('node:path'),
  fs = require('node:fs/promises');
const { artworkDefaults, validatePackMameArguments } = require('../mame-arguments');
const {
  buildCompetitionControllerProfile,
  COMPETITION_CONTROLLER_NAME,
} = require('../mame-controller-profile');
const { normalizePackContract } = require('../pack-contract');
const { verifyCompetitionManifest } = require('../competition-manifest');
const { validatePackProvenanceReceipt, remoteVerifiedProvenance } = require('../pack-provenance');
const { verifyProductIntegrityRoot } = require('../product-runtime-integrity');

async function discardCopy(home, cwd) {
  if (path.dirname(path.resolve(cwd)) !== path.resolve(home) || !/^game-[a-zA-Z0-9]{6}$/.test(path.basename(cwd))) throw Error('Directorio temporal inesperado');
  await fs.rm(cwd, {recursive:true,force:true,maxRetries:2});
}
async function prepare(options, practice = false) {
  const {home}=options;
  const cwd = await fs.mkdtemp(path.join(home, 'game-'));
  try {return await prepareCopy(options, practice, cwd);}
  catch(error) {await discardCopy(home,cwd).catch(()=>{});throw error;}
}
async function prepareCopy({library, receipt, runtimeRoot, pluginRoot, rootPath, expected}, practice, cwd){
  const packRoot = path.join(cwd, 'pack');
  // Resolve and verify the actual private copy, never write back to the library.
  for (const name of ['roms', 'scripts', 'artwork', 'pack.json', 'competition-manifest.json']) {
    const src = path.join(library, name);
    if(name==='artwork' && !(await fs.lstat(src).catch(error=>{if(error.code!=='ENOENT')throw error}))) continue;
    await fs.cp(src, path.join(packRoot, name), {
      recursive: true,
      filter: async (x) => {
        const st = await fs.lstat(x);
        if (st.isSymbolicLink() || !(st.isFile() || st.isDirectory()))
          throw Error('Recurso de pack no regular');
        return true;
      },
    });
  }
  const raw = JSON.parse(await fs.readFile(path.join(packRoot, 'pack.json'), 'utf8'));
  const { normalized: pack, errors } = normalizePackContract(raw, { packRoot });
  if (errors.length) throw Error(errors.join(' '));
  if(expected && (expected.packId!==pack.packId || expected.weekId!==pack.weekId || expected.rom!==pack.rom))
    throw Error('Ha cambiado el pack seleccionado.');
  const checked = await verifyCompetitionManifest({ ...pack, packRoot });
  const { receipt: proof } = validatePackProvenanceReceipt(receipt, {
    packId: pack.packId,
    competitionManifestSha256: checked.manifestSha256,
  });
  if (!proof) throw Error('La revisión no coincide con su recibo de origen');
  const provenance = remoteVerifiedProvenance(proof);
  const product = await verifyProductIntegrityRoot({ runtimeRoot, pluginRoot, rootPath });
  const { mame, capture } = pack.contract;
  const strategy = capture.automatic.strategy,
    version = product.root.mameVersion;
  const files = [
    ...checked.manifest.files,
    ...product.runtime.manifest.files,
    ...product.plugin.manifest.files,
  ];
  for (const name of ['core/attempt.lua', 'games/' + strategy + '.lua']) {
    if (!product.plugin.manifest.files.some((f) => f.path === name)) throw Error('Estrategia sin verificar');
  }
  const executable = path.join(runtimeRoot, process.platform === 'win32' ? 'mame.exe' : 'mame');
  const mode = practice ? 'practice' : 'competition';
  const visual = validatePackMameArguments(
    [...mame.launchArgs, ...mame.profiles[mode].launchArgs],
    'mame.launchArgs',
    { mode },
  );
  const args = [
    pack.rom,
    '-noreadconfig',
    '-nowriteconfig',
    '-nocheat',
    '-nonvram_save',
    '-norewind',
    '-noautosave',
    '-noconsole',
    '-nohttp',
    '-skip_gameinfo',
    '-noautoframeskip',
    '-frameskip',
    '0',
    '-rompath',
    mame.romDir,
    '-artpath',
    [mame.artworkDir, path.join(runtimeRoot, 'artwork')].filter(Boolean).join(';'),
    '-bgfx_path',
    path.join(runtimeRoot, 'bgfx'),
    '-homepath',
    '.',
    ...visual,
    ...artworkDefaults(pack, pack.rom, visual),
    '-throttle',
    '-speed',
    '1',
    '-norefreshspeed',
    '-nosyncrefresh',
  ];
  const dips = mame.profiles.competition.integrity.dips.map(({ portTag, mask, value }) => ({
    portTag,
    mask,
    value,
  }));
  if (practice) args.push('-noplugins');
  else {
    // Match the existing Competition bindings. Disable menu and pause before play.
    await fs.writeFile(
      path.join(cwd, COMPETITION_CONTROLLER_NAME + '.cfg'),
      buildCompetitionControllerProfile(),
      { flag: 'wx' },
    );
    args.push('-ctrlrpath', cwd, '-ctrlr', COMPETITION_CONTROLLER_NAME);
    const plugins = path.join(cwd, 'plugins');
    await fs.mkdir(plugins);
    await fs.copyFile(path.join(runtimeRoot, 'plugins', 'boot.lua'), path.join(plugins, 'boot.lua'));
    // The checked application plugin is the sole enabled code. Use MAME's path-list separator.
    args.push(
      '-plugins',
      '-plugin',
      'hsl-score',
      '-pluginspath',
      [plugins, path.dirname(pluginRoot)].join(';'),
    );
  }
  return {
    cwd,
    args,
    executable,
    dips,
    reader: capture.adapterPath,
    rom: pack.rom,
    strategy,
    version,
    verified: { count: files.length, bytes: files.reduce((sum, f) => sum + f.sizeBytes, 0), provenance },
    identity: {
      week: pack.weekId,
      pack: pack.packId,
      manifest: checked.manifestSha256,
      profile: 'mame-' + version + '/hsl-' + product.root.pluginVersion + '/' + strategy,
    },
  };
}
module.exports = { prepare, discardCopy };
