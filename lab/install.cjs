// Repackage ONLY private copies obtained from the two validated NSIS payloads
// and the installed 0.3.0 binary tree. No custom URL registration, shortcuts
// or launch after installation. Never used by a release task.
const path = require('node:path');
const versions = ['0.3.0', '0.3.1', '0.3.2'];
const v = process.env.HSL_LAB_VERSION;
if (!versions.includes(v)) throw Error('Lab version required');
const source = path.resolve(__dirname, '../../distribution', v);
const name = 'HSL F3 QA 9d287';
if (!require('node:fs').existsSync(path.join(source, name + '.exe')))
  throw Error('Expected private staging directory');
module.exports = {
  appId: 'org.hsl.lab.f3.9d287',
  productName: name,
  executableName: name,
  extraMetadata: { version: v, name: 'hsl-lab-f3-9d287' },
  directories: { output: path.join(__dirname, '../../distribution/isolated', v) },
  compression: 'store',
  win: { target: 'nsis', executableName: name, signAndEditExecutable: false },
  nsis: {
    include: path.join(__dirname, 'windows-qa.nsh'),
    guid: '3f8fdcd9-61bc-4ac2-95ac-387a3559d287',
    oneClick: false,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: false,
    createStartMenuShortcut: false,
    runAfterFinish: false,
    deleteAppDataOnUninstall: false,
    artifactName: 'qa-${version}.${ext}',
  },
  publish: null,
};
