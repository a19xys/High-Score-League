const assert = require("node:assert/strict");
const test = require("node:test");

test("competitive refusals inform the player without exposing the diagnostic payload", async () => {
  const { gameFailureDialog, renderAppDialog } = await import("../gui/renderer/components/app-dialog.js");
  for (const [authorizationCode, copy] of [
    ["CLIENT_VERSION", /versión del launcher/],
    ["PROFILE", /combinación de juego/],
    ["NOT_ELIGIBLE", /participación/],
    ["AUTH", /iniciar sesión/],
    ["OTHER", /conexión/],
  ]) {
    const activeDialog = gameFailureDialog("play", { ok: false, authorizationCode, summary: "internal-code" });
    const output = renderAppDialog({ activeDialog });
    assert.match(output, /role="alertdialog"/);
    assert.match(output, /data-dialog-initial-focus/);
    assert.match(output, copy);
    assert.doesNotMatch(output, /internal-code|CLIENT_VERSION|PROFILE|NOT_ELIGIBLE/);
  }
  assert.equal(gameFailureDialog("play", { ok: true }), null);
  assert.equal(gameFailureDialog("play", { ok: false, reason: "pack-update-required" }), null);
  assert.equal(gameFailureDialog("refresh", { ok: false }), null);
  assert.match(gameFailureDialog("practice", { ok: false }).title, /práctica/);
});
