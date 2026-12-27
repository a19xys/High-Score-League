// Use a disposable copy with the column layout of Activity v1. Never open the source for writing.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { open } = require('../src/local/hsl-local-app/src/attempt/store.cjs');
const dir = fs.mkdtempSync(path.join(__dirname, 'runs/schema-'));
const file = path.join(dir, 'attempts.sqlite');
fs.copyFileSync(path.join(__dirname, 'runs/offline1/attempts.sqlite'), file, fs.constants.COPYFILE_EXCL);
const seed = new DatabaseSync(file);
seed.exec('ALTER TABLE attempt DROP COLUMN observed; PRAGMA user_version=1');
const { owner } = seed.prepare('select owner from session').get();
function data(db) {
  return [
    'select * from session',
    'select run,n,start,state,reason,body,sig from attempt order by n',
    'select * from delivery order by n',
  ].map((q) => db.prepare(q).all());
}
const original = data(seed);
assert.equal(original[1].length, 2);
assert.equal(original[2][0].state, 'confirmed');
seed.close();
for (let i = 0; i < 2; i++) {
  const migrated = open(file, owner);
  assert.equal(migrated.info().integrity, 'ok');
  assert.equal(migrated.list().length, 2);
  assert.equal(migrated.recover(), 0);
  migrated.close();
}
const backups = fs.readdirSync(dir).filter((x) => x.startsWith('attempts.sqlite.v1-backup-'));
assert.equal(backups.length, 1);
for (const [target, version] of [
  [file, 2],
  [path.join(dir, backups[0]), 1],
]) {
  const db = new DatabaseSync(target, { readOnly: true });
  assert.equal(db.prepare('pragma user_version').get().user_version, version);
  assert.deepEqual(data(db), original);
  assert.equal(db.prepare('pragma foreign_key_check').all().length, 0);
  db.close();
}
console.log(
  'PASS schema 1 layout -> 2, two opens, one backup, retained signature, receipt, rejected attempt',
);
