const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { createSessionResult } = require("../src/session-result");
const { readPlayerScores } = require("../src/player-scores");
const { projectAttempts } = require("../src/attempt/launcher.cjs");
const { readArchivedQueues } = require("../gui/launcher-service");
const { resolveScopedQueue } = require("../src/scoped-queue");

const config = { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "public" };
const owner = "player";
const session = { hasSession: true, userId: owner };
const game = { displayName: "Space Invaders", weekId: "week", packId: "pack", rom: "invaders" };
const first = { id: "a", week_id: "week", player_id: owner, score: 5100,
  is_valid: true, submitted_at: "2026-12-19T13:45:00Z",
  week: { week_number: 1, season: { name: "Temporada 1" }, game: { title: game.displayName } } };
const second = { ...first, id: "b", submitted_at: "2026-12-19T13:46:00Z", score: 300 };
function resolveSession({ force }, id = owner) {
  return createSessionResult({
    status: force ? "refreshed" : "valid",
    sessionRevision: force ? 2 : 1,
    storedSession: {
      schemaVersion: 1, supabaseUrl: config.supabaseUrl, user: { id },
      session: { access_token: force ? "new" : "old", expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "secret" },
    },
  });
}
function page(items, range) {
  return Response.json(items, { headers: { "content-range": range } });
}
const load = (fetchImpl, options = {}) => readPlayerScores({ config, owner, resolveSession, fetchImpl, ...options });
const model = () => import("../gui/renderer/player-scores.js");

test("scores use the active account, canonical 401 retry and every page including server caps", async () => {
  let calls = 0;
  const result = await load(async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    assert.equal(pathname, "/rest/v1/submissions");
    assert.equal(searchParams.get("player_id"), "eq.player");
    assert.equal(searchParams.get("order"), "submitted_at.desc,id.desc");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.apikey, "public");
    if (calls++ === 0) return new Response(null, { status: 401 });
    assert.equal(init.headers.Authorization, "Bearer new");
    return searchParams.get("offset") === "0" ? page([second], "0-0/2") : page([first], "1-1/2");
  });
  assert.equal(calls, 3);
  assert.equal(result.status, "ready");
  assert.deepEqual(result.rows.map(row => row.score), [300, 5100]);
  assert.equal(result.rows[0].title, game.displayName);
  assert.doesNotMatch(JSON.stringify(result), /secret|Bearer|access_token/);
});

test("incomplete, unauthorized or mixed responses never become an empty history or a partial record", async () => {
  for (const fetchImpl of [
    () => new Response(null, { status: 403 }),
    () => page([{ ...first, player_id: "other" }], "0-0/1"),
    () => page([{ ...first, is_valid: null }], "0-0/1"),
    () => page([first], "0-0/2"),
    () => page([], "*/0"),
    () => Response.json([]),
    () => { throw Error("offline"); },
  ]) assert.deepEqual(await load(fetchImpl), { owner, status: "unavailable" });
  let calls = 0;
  await load(() => { calls++; }, { resolveSession: options => resolveSession(options, "other") });
  assert.equal(calls, 0);
  const empty = await load(url => url.includes("/profiles?") ? Response.json([{ id: owner }]) : page([], "*/0"));
  assert.deepEqual(empty, { owner, status: "ready", rows: [] });
});

test("records use only valid server submissions, including equal scores, and reconcile a lost receipt", async () => {
  const box = () => ({ count: 0, validCount: 0, items: [] });
  const queue = { pending: box(), failed: box(), sent: box(), totals: {} };
  const base = { run: "r", n: 1, week: "week", pack: "pack", state: "published",
    result: { score: 5100, endHi: 12345 }, delivery: "uncertain" };
  projectAttempts({ pack: game }, queue, [
    base, { ...base, n: 2, delivery: "confirmed", receipt: "b" },
    { ...base, n: 3, result: { score: 99000, endHi: 13000 }, delivery: "pending" },
    { ...base, n: 4, week: "other", delivery: "denied", receipt: "EXPIRED" },
  ]);
  assert.equal(queue.totals.pending, 2);
  assert.equal(queue.otherWeeks.length, 1);
  const duplicate_key = "hsl:attempt:" + createHash("sha256").update("r/1").digest("hex");
  const playerScores = await load(() => page([
    { ...first, duplicate_key }, { ...first, id: "tie" }, second,
    { ...second, id: "bad", score: 200000, is_valid: false },
    { ...first, id: "different", week_id: "other", week: { game: { title: "Pac-Man" } }, score: 8000 },
  ], "0-4/5"));
  const state = { playerScores, data: { session, game, queue } };
  const { scoreSummary } = await model();
  playerScores.context = (await model()).scoreContext(state);
  const current = scoreSummary(state);
  assert.equal(current.best.score, 5100);
  assert.equal(current.latest.score, 300);
  assert.equal(current.rows.length, 5);
  assert.equal(current.pending, 1);
  assert.equal(current.attention, 0);
  assert.equal(current.rows.filter(row => row.kind === "invalid").length, 1);
  assert.deepEqual(current.top.map(row => row.score), [5100, 5100, 300]);
  const all = scoreSummary(state, true);
  assert.equal(all.best, null);
  assert.deepEqual(all.top, []);
  assert.equal(all.confirmed, 4);
  assert.equal(all.games, 2);
  assert.equal(scoreSummary(state, true).rows.length, 7);
  const { renderActivityDrawer } = await import("../gui/renderer/components/queue-panel.js");
  const visible = renderActivityDrawer(state).replace(/<details[\s\S]*?<\/details>/g, "");
  assert.match(visible, /Space Invaders/);
  const summary = renderActivityDrawer({ ...state, allScores: true }).split("<h3>Historial")[0];
  assert.match(summary, /Partidas confirmadas/);
  assert.doesNotMatch(summary, /Récord|8\.000|5\.100|mejor/i);
  assert.doesNotMatch(visible, /r\/1|hsl:attempt:|Acuse|EXPIRED/);
  assert.equal(scoreSummary({ ...state, playerScores: { owner, status: "offline" } }).best, null);
});

test("archived events remain read-only, scoped by account, and a previous pack can be inspected offline", async t => {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "hsl-scores-"));
  t.after(() => fs.rm(userDataDir, { recursive: true, force: true }));
  const config = { userDataDir, pack: { ...game, packId: "old" } };
  const { scopedPendingDir } = resolveScopedQueue(config, session);
  await fs.mkdir(scopedPendingDir, { recursive: true });
  const file = path.join(scopedPendingDir, "local.json");
  const raw = JSON.stringify({ game: game.displayName, rom: game.rom, score: 410 });
  await fs.writeFile(file, raw);
  const packs = [{ ...config.pack, title: game.displayName }];
  assert.deepEqual(await readArchivedQueues(config, { ...session, userId: "other" }, packs), []);
  const archives = await readArchivedQueues(config, session, packs);
  const { scoreSummary } = await model();
  const state = { data: { game, session }, archivedScores: { owner, archives } };
  state.archivedScores.context = (await model()).scoreContext(state);
  assert.equal(scoreSummary(state, true).attention, 1);
  assert.equal(scoreSummary(state, true).rows[0].title, game.displayName);
  assert.equal(scoreSummary(state).rows.length, 0);
  assert.equal(await fs.readFile(file, "utf8"), raw);
});

test("no cross-account responses, no polling on unrelated renders, refresh on reconciliation and reconnect", async () => {
  const { createStore } = await import("../gui/renderer/state.js");
  const { createScoreReader } = await model();
  const store = createStore({ data: { session }, connectivity: { reachability: "connected" } });
  const resolvers = [];
  const refresh = createScoreReader(store, () => new Promise(resolve => resolvers.push(resolve)));
  const old = refresh();
  await refresh();
  assert.equal(resolvers.length, 1);
  store.setState({ data: { session: { ...session, userId: "new" } } });
  const next = refresh();
  resolvers[1]({ owner: "new", status: "ready", rows: [] });
  await next;
  resolvers[0]({ owner, status: "ready", rows: [first] });
  await old;
  assert.equal(store.getState().playerScores.owner, "new");
  store.setState({ data: { session: { ...session, userId: "new" }, queue: { lastSuccessAt: "now" } } });
  const ack = refresh();
  resolvers[2](null);
  await ack;
  assert.equal(store.getState().playerScores.status, "unavailable");
  store.setState({ connectivity: { reachability: "offline" } });
  await refresh();
  assert.equal(store.getState().playerScores.status, "offline");
  store.setState({ connectivity: { reachability: "connected" } });
  const online = refresh();
  resolvers[3]({ owner: "new", status: "ready", rows: [] });
  await online;
  assert.equal(store.getState().playerScores.status, "ready");
});

test("the detail has one prioritized, actionable notice and no list for absent secondary actions", async () => {
  const { renderGameActionsRegion, renderGameIdentityRegion, renderGameActivityRegion } = await import("../gui/renderer/components/game-panel.js");
  const data = { game: { ...game, manual: { available: false } }, session, readiness: { canPractice: true },
    competitionAccess: { canPlayCompetition: false, reason: "week-closed" } };
  assert.doesNotMatch(renderGameActionsRegion({ data }), /action-block-reasons/);
  assert.doesNotMatch(renderGameIdentityRegion({ data }), /state-notice/);
  const html = renderGameActivityRegion({ data });
  assert.match(html, /state-notice--info/);
  assert.doesNotMatch(html.split("</section>")[0], /manual|ranking/i);
  data.game.errorCode = "unsupported_pack_version";
  const blocked = renderGameActivityRegion({ data });
  assert.equal((blocked.match(/class="state-notice /g) || []).length, 1);
  assert.match(blocked, /Actualiza este juego/);
  assert.doesNotMatch(blocked, /formato 2|contract|ha terminado/i);
});

test("top scores are per competition and show only the available places, even for zero", async () => {
  const { renderActivityDrawer, renderActivitySummaryCard } = await import("../gui/renderer/components/queue-panel.js");
  const rows = [
    { id: "p", weekId: "week", gameId: "invaders", title: game.displayName, valid: true, score: 0, date: first.submitted_at },
    { id: "q", weekId: "earlier", gameId: "invaders", title: game.displayName, valid: true, score: 50000, date: second.submitted_at },
  ];
  const state = { playerScores: { owner, status: "ready", rows }, data: { session, game } };
  state.playerScores.context = (await model()).scoreContext(state);
  const current = renderActivityDrawer(state);
  assert.match(current, /Récord personal[\s\S]*<strong>0<\/strong>/);
  assert.doesNotMatch(current, /2\.ª mejor|3\.ª mejor|50\.000/);
  const { scoreSummary } = await model();
  assert.equal(scoreSummary(state, true).games, 1);
  assert.equal(scoreSummary(state, true).confirmed, 2);
  for (const status of ["offline", "waiting", "loading", "unavailable"]) {
    state.playerScores.status = status;
    assert.doesNotMatch(renderActivitySummaryCard(state), /Aún no tienes|Récord personal/);
  }
  state.playerScores.status = "ready";
  state.playerScores.rows = [];
  assert.match(renderActivitySummaryCard(state), /Aún no tienes/);
});
