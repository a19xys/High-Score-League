const path = require('node:path'),
  fs = require('node:fs'),
  { spawnSync } = require('node:child_process');
const exe = path.resolve(__dirname, '../src/local/hsl-local-app/.cache/product/mame/0.287/runtime/mame.exe');
const script = path.join(__dirname, (process.argv[2] || 'starts') + '.lua');
const home = fs.mkdtempSync(path.join(__dirname, 'runs/probe-'));
const r = spawnSync(
  exe,
  [
    'invaders',
    '-noreadconfig',
    '-nowriteconfig',
    '-noplugins',
    '-nocheat',
    '-skip_gameinfo',
    '-nothrottle',
    '-noautoframeskip',
    '-frameskip',
    '0',
    '-video',
    'none',
    '-sound',
    'none',
    '-keyboardprovider',
    'none',
    '-nomouse',
    '-nojoystick',
    '-rompath',
    path.join(__dirname, 'library/Space Invaders/roms'),
    '-seconds_to_run',
    '1000',
    '-autoboot_delay',
    '0',
    '-autoboot_script',
    script,
  ],
  {
    cwd: home,
    env: { ...process.env, HOME: home, APPDATA: home, LOCALAPPDATA: home },
    timeout: 120000,
    windowsHide: true,
    stdio: 'inherit',
  },
);
if (r.error) throw r.error;
process.exitCode = r.status ?? 1;
