const assert = require("node:assert/strict");
const test = require("node:test");
const path = require("node:path");
const fs = require("node:fs/promises");
const os = require("node:os");
const { EventEmitter } = require("node:events");
const { createManualReader } = require("../gui/manual-reader");
const { loadConfig } = require("../src/config");
const { safeRankingUrl } = require("../src/ranking-capabilities-service");
const { OFFICIAL_HSL_ORIGIN } = require("../src/hsl-origin");

function player(revision = 1, origin = "https://qa.example") {
  return {
    session: { hasSession: true, userId: "owner", sessionRevision: revision },
    game: { displayName: "Juego de prueba", weekId: "week", weekNumber: 1 },
    remoteConfiguration: { hslOrigin: origin },
  };
}

function scores(data, points) {
  return {
    owner: data.session.userId, sessionRevision: data.session.sessionRevision,
    hslOrigin: data.remoteConfiguration.hslOrigin, status: "ready",
    rows: [{ id: "receipt-secret", weekId: "week", valid: true, score: points }],
  };
}

test("refresh preserves only a matching snapshot, rejects reordered results and respects zero", async () => {
  const { createStore } = await import("../gui/renderer/state.js");
  const { createScoreReader, scoreSummary } = await import("../gui/renderer/player-scores.js");
  const data = player();
  const store = createStore({ data, connectivity: { reachability: "connected" } });
  const read = [];
  const refresh = createScoreReader(store, () => new Promise(resolve => read.push(resolve)));
  const current = () => scoreSummary(store.getState());
  const first = refresh();
  assert.equal(current().status, "loading");
  read[0](scores(data, 0));
  await first;
  const slow = refresh("retry");
  assert.equal(current().refreshing, true);
  assert.equal(current().best.score, 0);
  store.setState({ data: { ...data, game: { ...data.game, weekId: "elsewhere" } } });
  assert.equal(current().best, null);
  store.setState({ data: player(2) });
  assert.equal(current().best, null);
  const recent = refresh();
  read[2](scores(player(2), 5));
  await recent;
  read[1](scores(data, 12000));
  await slow;
  assert.equal(current().best.score, 5);
  store.setState({ data: player(2, "https://other.example") });
  assert.equal(current().best, null);
  const wrong = refresh();
  read[3](scores(player(2), 500));
  await wrong;
  assert.equal(current().status, "unavailable");
});

test("archived activity is reused for this drawer only and cannot cross a session or deployment", async () => {
  const { createStore } = await import("../gui/renderer/state.js");
  const { createArchiveReader, scoreSummary } = await import("../gui/renderer/player-scores.js");
  const data = player();
  const store = createStore({ data, connectivity: { deploymentGeneration: 1 } });
  let calls = 0;
  const load = createArchiveReader(store, async () => {
    calls++;
    return { ...scores(data, 0), archives: [{ historical: true, box: "pending", packKey: "old", score: 45 }] };
  });
  await load();
  await load();
  assert.equal(calls, 1);
  assert.equal(scoreSummary(store.getState(), true).rows.length, 1);
  assert.equal(scoreSummary(store.getState()).rows.length, 0);
  store.setState({ connectivity: { deploymentGeneration: 2 } });
  assert.equal(scoreSummary(store.getState(), true).rows.length, 0);
  const late = load();
  store.setState({ data: player(2) });
  await late;
  assert.equal(scoreSummary(store.getState(), true).rows.length, 0);
  await load();
  assert.equal(store.getState().archivedScores.status, "error");
});

test("incidents filter the full chronology, exclude final outcomes and reconcile by receipt", async () => {
  const { scoreContext, scoreSummary } = await import("../gui/renderer/player-scores.js");
  const { renderActivityDrawer } = await import("../gui/renderer/components/queue-panel.js");
  const { renderScoreDiagnostics } = await import("../gui/renderer/components/score-diagnostics.js");
  const data = player();
  const official = scores(data, 88);
  official.rows.push(...Array.from({ length: 40 }, (_, i) => ({
    id: "id-" + i, valid: i !== 0, weekId: "week", date: "2026-03-01", score: 40,
  })));
  const item = { box: "failed", score: 99301, weekId: "week", filename: "path-secret", outcome: "review" };
  data.queue = { pending: { items: [{ box: "pending", score: 444, weekId: "week", delivery: "uncertain" }] },
    failed: { items: [
      item, { ...item, score: 1, outcome: "invalid" }, { ...item, score: 2, outcome: "interrupted" },
      { ...item, score: 3, historical: true },
    ] } };
  const state = { data, playerScores: { ...official, context: scoreContext({ data }) } };
  assert.equal(scoreSummary(state).attention, 1);
  assert.equal(scoreSummary(state).pending, 1);
  assert.equal(scoreSummary(state).best.score, 88);
  const html = renderActivityDrawer(state);
  assert.match(html, /Ver 1 incidencia/);
  assert.doesNotMatch(html, /path-secret|receipt-secret|Detalles técnicos|99\.301/);
  const subset = renderActivityDrawer({ ...state, scoreIssues: true });
  assert.match(subset, /99\.301/);
  assert.match(subset, /Volver al historial/);
  assert.equal((subset.match(/class="score-row"/g) || []).length, 1);
  assert.match(renderScoreDiagnostics(state), /path-secret/);
  item.receipt = "receipt-secret";
  assert.equal(scoreSummary(state).attention, 0);
  assert.match(renderActivityDrawer({ ...state, scoreIssues: true }), /Ya no hay incidencias/);
});

test("separate native buttons, weekly header, safe names and a dedicated account form", async () => {
  const { renderPackCard } = await import("../gui/renderer/components/pack-card.js");
  const { renderLibraryFilters, libraryPanelTestApi } = await import("../gui/renderer/components/library-panel.js");
  const { renderAccountControl } = await import("../gui/renderer/components/header.js");
  const account = { userId: "owner", email: "player@example.test", isActive: true };
  const data = { ...player(), accounts: { knownAccounts: [account] } };
  const state = { data, librarySortBy: "weeks", accountMenuOpen: true };
  for (const view of ["covers", "list", "icons"]) {
    const card = renderPackCard({ id: "p", weekNumber: 3, seasonName: "Liga", status: "error" }, state, view);
    assert.match(card, /<button[^>]*use-library-pack[^>]*><\/button>\s*<button[^>]*toggle-library-favorite/);
    assert.match(card, /class="pack-card__subtitle-text">Semana 3</);
    assert.doesNotMatch(card, /role="button"/);
  }
  const seasons = [{ seasonId: "hidden-id" }, { seasonId: "another" }];
  assert.equal(libraryPanelTestApi.groupPacks(seasons.slice(1), "weeks", seasons)[0].title, "Temporada sin nombre 2");
  const filters = renderLibraryFilters({ ...state, libraryFiltersOpen: true,
    data: { library: { directory: { path: "fixture", available: true }, packs: [{}] } } }, seasons);
  assert.match(filters, /Temporada sin nombre 1/);
  assert.match(filters, /Temporada sin nombre 2/);
  assert.doesNotMatch(filters, />hidden-id</);
  const menu = renderAccountControl(state);
  assert.match(menu, /Cuenta activa/);
  assert.doesNotMatch(menu, /data-action="logout"|Mis puntuaciones|remove-known-account/);
  const actions = renderAccountControl({ ...state, accountOptionsId: "owner" });
  assert.match(actions, /data-action="logout"/);
  assert.match(actions, /data-action="remove-known-account"/);
  const form = renderAccountControl({ ...state, authFormOpen: true });
  assert.doesNotMatch(form, /known-accounts/);
  assert.match(form, /Volver/);
});

test("sync feedback requires a verified scope, recent official result, completed archive and readable queue", async () => {
  const { scoreContext } = await import("../gui/renderer/player-scores.js");
  const { renderActivityDrawer, renderActivitySummaryCard } = await import("../gui/renderer/components/queue-panel.js");
  const data = player();
  data.game.seasonName = "Temporada de prueba";
  data.scope = { packKey: "pack" };
  data.queue = { pending: { items: [] }, failed: { items: [] }, sent: { items: [] },
    totals: { pending: 0, failed: 0, sent: 0 } };
  data.autoSync = { status: "idle" };
  const state = { data, connectivity: { reachability: "connected" } };
  const snapshot = { ...scores(data, 0), context: scoreContext(state), checkedAt: Date.now() };
  const ok = /Todas tus puntuaciones están al día/;
  for (const change of [{ status: "loading" }, { status: "offline" }, { status: "unavailable" },
    { checkedAt: null }, { rows: [] }, { stale: true }, { refreshing: true }]) {
    state.playerScores = { ...snapshot, ...change };
    assert.doesNotMatch(renderActivitySummaryCard(state) + renderActivityDrawer(state), ok);
  }
  state.playerScores = { ...snapshot, rows: [] };
  assert.match(renderActivitySummaryCard(state), /score-message--empty/);
  assert.doesNotMatch(renderActivitySummaryCard(state), /score-updates/);
  assert.doesNotMatch(renderActivityDrawer(state), /score-message--empty/);
  state.playerScores = snapshot;
  assert.match(renderActivitySummaryCard(state), ok);
  assert.match(renderActivityDrawer(state), /Juego de prueba<\/h3>\s*<span>Temporada de prueba · Semana 1<\/span>/);
  const all = { ...state, allScores: true };
  assert.doesNotMatch(renderActivityDrawer(all), ok);
  all.archivedScores = { context: snapshot.context, owner: "owner", archives: [], status: "ready" };
  assert.match(renderActivityDrawer(all), ok);
  data.queue.failed.unavailable = true;
  assert.doesNotMatch(renderActivityDrawer(state), ok);
  data.queue.failed.unavailable = false;
  data.queue.totals.pending = 1;
  assert.doesNotMatch(renderActivityDrawer(state), ok);
  data.queue.pending.items.push({ box: "pending", weekId: "week", score: 7 });
  assert.match(renderActivityDrawer(state), /1 pendiente de sincronización/);
  assert.doesNotMatch(renderActivityDrawer(state), ok);
  state.playerScores = { ...snapshot, rows: [] };
  assert.match(renderActivitySummaryCard(state), /1 pendiente de sincronización/);
});

test("official packaged ranking ignores developer overrides, local QA remains independent", () => {
  const productConfig = require("../electron-builder.config.cjs").extraMetadata.hslProduct;
  const environment = { HSL_ORIGIN: "http://localhost:3000" };
  const example = path.join(__dirname, "..", "config.example.json");
  const production = loadConfig(example, undefined, { environment, productRuntime: { isPackaged: true, productConfig } });
  assert.equal(production.hslOrigin, OFFICIAL_HSL_ORIGIN);
  assert.equal(production.hslOrigin, "https://highscoreleague.com");
  assert.equal(safeRankingUrl("https://highscoreleague.com/weeks/1", production.hslOrigin), "https://highscoreleague.com/weeks/1");
  assert.equal(safeRankingUrl("https://old.example/weeks/1", production.hslOrigin), null);
  assert.equal(loadConfig(example, undefined, { environment, productRuntime: { isPackaged: false } }).hslOrigin, environment.HSL_ORIGIN);
});

test("PDF reuses its window, restores from minimized, isolates content and permits reopening", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hsl-reader-"));
  t.after(() => fs.rm(dir, { force: true, recursive: true }));
  const file = path.join(dir, "Manual #1.pdf");
  await fs.writeFile(file, "%PDF-1.6");
  const windows = [];
  const partition = {
    setPermissionRequestHandler() {}, setPermissionCheckHandler() {},
    webRequest: { onBeforeRequest(fn) { partition.check = fn; } },
  };
  class Reader extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler: fn => { this.canOpen = fn; } });
      windows.push(this);
    }
    removeMenu() {}
    contentView = { addChildView: view => { this.view = view; } };
    getContentSize() { return [920, 800]; }
    async loadFile(file, options) { this.caption = options.query.title; }
    isMinimized() { return true; }
    restore() { this.restored = true; }
    show() {}
    focus() { this.focused = true; }
    isDestroyed() { return false; }
  }
  class Pdf {
    constructor(options) {
      this.options = options;
      this.webContents = Object.assign(new EventEmitter(), {
        setWindowOpenHandler: fn => { this.canOpen = fn; },
        loadURL: async url => { this.url = url; },
        isDestroyed: () => false, focus() {}, close: () => { this.closed = true; },
      });
    }
    setBackgroundColor(color) { this.background = color; }
    setBounds(bounds) { this.bounds = bounds; }
  }
  const open = createManualReader({ BrowserWindow: Reader, WebContentsView: Pdf, titleHeight: 32, getParent: () => null,
    session: { fromPartition: () => partition }, openExternalFile: () => "external" });
  await Promise.all([open(file, dir, "Liga & Juego"), open(file, dir, "Liga & Juego")]);
  assert.equal(windows.length, 1);
  assert.ok(windows[0].restored && windows[0].focused);
  assert.equal(windows[0].options.webPreferences.sandbox, true);
  assert.equal(windows[0].options.webPreferences.preload, undefined);
  assert.deepEqual(windows[0].canOpen(), { action: "deny" });
  assert.equal(windows[0].caption, "High Score League · Liga & Juego (Manual)");
  const pdf = windows[0].view;
  assert.equal(pdf.options.webPreferences.session, partition);
  assert.equal(pdf.options.webPreferences.sandbox, true);
  assert.equal(pdf.options.webPreferences.preload, undefined);
  assert.equal(pdf.options.webPreferences.nodeIntegration, false);
  assert.deepEqual(pdf.bounds, { x: 0, y: 32, width: 920, height: 768 });
  assert.deepEqual(pdf.canOpen(), { action: "deny" });
  const blocked = url => { let value; partition.check({ url }, response => { value = response.cancel; }); return value; };
  assert.equal(blocked("https://example.test"), true);
  assert.equal(blocked("file:///private.txt"), true);
  assert.equal(blocked(pdf.url), false);
  windows[0].emit("closed");
  assert.ok(pdf.closed);
  assert.equal(blocked(pdf.url), true);
  await open(file, dir);
  assert.equal(windows.length, 2);
  assert.equal(await open("manual.html", dir), "external");
});
