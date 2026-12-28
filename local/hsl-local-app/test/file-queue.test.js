const test = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {readFailureNote}=require("../src/file-queue");
async function withTempDir(fn) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "hsl-queue-test-"));

  try {
    return await fn(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

test("readFailureNote returns the stored failed reason", async () => {
  await withTempDir(async (dir) => {
    const config = {
      eventsFailedDirAbs: path.join(dir, "failed"),
    };
    await fsp.mkdir(config.eventsFailedDirAbs, { recursive: true });
    await fsp.writeFile(path.join(config.eventsFailedDirAbs,"score.json.failed.txt"),"failedAt=2026-07-12T10:00:00Z\nreason=HTTP 403: player is not joined to season");

    const note = await readFailureNote(config, "score.json");

    assert.equal(note.exists, true);
    assert.equal(note.reason, "HTTP 403: player is not joined to season");
    assert.match(note.failedAt, /^\d{4}-/);
  });
});
