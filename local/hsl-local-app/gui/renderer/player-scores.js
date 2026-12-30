// The server returns the whole account. View changes only re-filter the same snapshot.
export function scoreContext({ data, connectivity }) {
  const { session, remoteConfiguration } = data || {};
  if (!session?.hasSession || session.requiresLogin || !session.userId) return null;
  return JSON.stringify([session.userId, session.sessionRevision, remoteConfiguration?.hslOrigin,
    connectivity?.deployment?.environment, connectivity?.deployment?.apiVersion, connectivity?.deploymentGeneration]);
}

function matchesRequest(result, data) {
  return result?.owner === data.session.userId
    && result.sessionRevision === data.session.sessionRevision
    && result.hslOrigin === data.remoteConfiguration?.hslOrigin;
}

// Only delay the skeleton and local archive hint. The official check is
// announced immediately, including when a previous result stays visible.
async function readWithProgress(read, show) {
  let visibleAt;
  const timer = setTimeout(() => {
    if (show()) visibleAt = Date.now();
  }, 160);
  let result;
  try {
    result = await read();
  } catch {
    // Each reader presents its own error and keeps account checks in force.
  } finally {
    clearTimeout(timer);
  }
  const completedAt = Date.now();
  const remaining = visibleAt === undefined ? 0 : 240 - (completedAt - visibleAt);
  if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining));
  return { result, completedAt };
}

export function createArchiveReader(store, read) {
  return async function load(force = false) {
    const current = store.getState();
    const context = scoreContext(current);
    if (!context) return;
    const owner = current.data.session.userId;
    const previous = current.archivedScores?.context === context ? current.archivedScores : null;
    if (previous?.status === "loading" || (!force && previous?.status === "ready")) return;
    let loading = { owner, context, status: "loading", archives: previous?.archives };
    const active = () => store.getState().archivedScores === loading && scoreContext(store.getState()) === context;
    store.setState({ archivedScores: loading });
    const { result } = await readWithProgress(read, () => {
      if (!active()) return false;
      loading = { ...loading, showProgress: true };
      store.setState({ archivedScores: loading });
      return true;
    });
    if (!active()) return;
    store.setState({ archivedScores: matchesRequest(result, current.data) && Array.isArray(result.archives)
      ? { ...result, context, status: "ready" } : { owner, context, status: "error" } });
  };
}

// Read independently of launcher snapshots. A late response must never replace
// the current account's history, even after switching away and back.
export function createScoreReader(store, read, page) {
  let generation = 0;
  let previousKey = null;
  let refreshedAt = 0;
  const freshnessMs = 30_000;
  const minimumCheckMs = 1_500;
  const intervalMs = 60_000;
  let nextCheckAt;
  let timer;

  // A single deadline follows each completed check, including manual retries.
  // Hidden windows catch up once on return, without queuing missed ticks.
  function schedule() {
    clearTimeout(timer);
    if (!page || page.hidden || nextCheckAt === undefined) return;
    timer = setTimeout(() => {
      if (page.hidden) return;
      if (store.getState().busy) {
        nextCheckAt = Date.now() + intervalMs;
        schedule();
        return;
      }
      refresh("automatic");
    }, Math.max(0, nextCheckAt - Date.now()));
  }
  page?.addEventListener("visibilitychange", schedule);
  return refresh;

  async function refresh(reason, archiveRead) {
    const state = store.getState();
    const { data, connectivity, playerScores } = state;
    const context = scoreContext(state);
    const session = data?.session;
    const owner = session?.hasSession && session.userId;
    const status = !owner || session.requiresLogin ? "locked"
      : connectivity?.reachability === "offline" ? "offline"
        : connectivity?.reachability !== "connected" ? "waiting" : "loading";
    const key = JSON.stringify([context, status, data?.queue?.lastSuccessAt]);
    if (key === previousKey && (playerScores?.refreshing || playerScores?.status === "loading")) return;
    if (key === previousKey && reason !== "retry" && reason !== "automatic"
        && !(reason === "open" && Date.now() - refreshedAt >= freshnessMs)) return;
    clearTimeout(timer);
    nextCheckAt = undefined;
    previousKey = key;
    const request = ++generation;
    const current = playerScores?.context === context ? playerScores : null;
    const previous = current?.status === "ready" ? current : null;
    const pending = status === "loading" && previous
      ? { ...previous, refreshing: true, refreshError: false }
      : { owner, status, context };
    store.setState({ playerScores: pending });
    if (status !== "loading") return;

    // Keep the label and the lock in the same store across both views.
    const minimum = new Promise(resolve => setTimeout(resolve, minimumCheckMs));
    const active = () => request === generation && scoreContext(store.getState()) === context;
    const { result, completedAt } = await readWithProgress(read, () => {
      if (!active() || previous) return false;
      store.setState({ playerScores: { ...pending, showProgress: true } });
      return true;
    });
    if (!active()) return;
    const ready = matchesRequest(result, data) && result.status === "ready" && Array.isArray(result.rows);
    // Fast initial reads can populate the records before the label changes.
    if (ready && !previous) {
      store.setState({ playerScores: { ...result, context, refreshing: true } });
    }
    await Promise.all([minimum, archiveRead]);
    if (!active()) return;
    nextCheckAt = Date.now() + intervalMs;
    schedule();
    if (!ready) {
      // Only a successful query can advance checkedAt. A failed refresh never
      // certifies old results as current or turns an old empty list into a fact.
      refreshedAt = 0;
      store.setState({ playerScores: previous?.rows.length
        ? { ...previous, refreshError: true, refreshing: false }
        : { owner, context, status: "unavailable", checkedAt: current?.checkedAt } });
      return;
    }
    refreshedAt = completedAt;
    store.setState({ playerScores: { ...result, context, checkedAt: refreshedAt } });
  }
}

function inContext(row, game) {
  if (game?.weekId) return row.weekId === game.weekId;
  // A shared ROM or game name does not identify a competition.
  return Boolean(!row.weekId && game?.packId && row.packId === game.packId);
}

function eventKey(row) {
  return row.runId && row.candidateId ? JSON.stringify([row.runId, row.candidateId]) : row.duplicateKey;
}

// Failed delivery is not necessarily actionable. Terminal outcomes stay in the
// chronology. A matching server record always supersedes the local assessment.
function localKind(item) {
  if (item.box === "sent") return "sent";
  if (item.historical) return item.box === "pending" ? "attention" : "archived";
  if (item.outcome === "review") return "attention";
  if (item.outcome === "interrupted") return "interrupted";
  if (item.outcome === "invalid" || item.delivery === "denied") return "ineligible";
  if (item.box === "failed" || item.ok === false) return "attention";
  return "pending";
}

export function competitionLabel({ seasonName, weekNumber }) {
  const season = seasonName?.trim();
  const week = String(weekNumber ?? "").trim();
  return [season, week && (/^semana\b/i.test(week) ? week : "Semana " + week)].filter(Boolean).join(" · ");
}

function describe(row, pack) {
  const title = row.title || pack?.title || "Juego sin identificar";
  const week = row.weekNumber || pack?.weekNumber;
  const competition = competitionLabel({ seasonName: row.season || pack?.seasonName, weekNumber: week });
  return { ...row, title, competition };
}

export function scoreSummary(state, all = false) {
  const { game, session, library, queue = {} } = state.data || {};
  const packs = library?.packs || [];
  const byWeek = new Map(packs.filter(pack => pack.weekId).map(pack => [pack.weekId, pack]));
  const byPack = new Map(packs.filter(pack => pack.packId).map(pack => [pack.packId, pack]));
  const context = scoreContext(state);
  const belongs = snapshot => context && snapshot?.owner === session.userId &&
    snapshot.context === context;
  const source = belongs(state.playerScores) ? state.playerScores : null;
  const identified = game?.weekId || game?.packId;
  const status = !context ? "locked"
    : !all && !identified ? "unlinked"
    : source?.status || "waiting";
  const history = status === "ready" ? source.rows : [];
  const titles = new Map();
  const receipts = new Map();
  const keys = new Map();
  const rows = [];
  const details = [];
  const unscored = [];
  for (const row of history) {
    if (!all && !inContext(row, game)) continue;
    const official = describe({ ...row, kind: row.valid ? "official" : "invalid" }, byWeek.get(row.weekId));
    if (row.title) titles.set(row.weekId, row.title);
    if (row.id) receipts.set(row.id, official);
    if (eventKey(row)) keys.set(eventKey(row), official);
    rows.push(official);
  }

  const archive = all && belongs(state.archivedScores) ? state.archivedScores : null;
  const local = !context ? [] : [
    ...(queue.pending?.items || []), ...(queue.failed?.items || []), ...(queue.sent?.items || []),
    ...(queue.unscored || []), ...(all ? queue.otherWeeks || [] : []),
    ...(archive?.archives || []).filter(item => item.packKey !== state.data.scope?.packKey),
  ];
  for (const item of local) {
    const weekId = item.weekId || (!item.packKey && !item.historical && game?.weekId) || null;
    const candidate = byPack.get(item.packId || item.game);
    const pack = byWeek.get(weekId) || (!weekId || candidate?.weekId === weekId ? candidate : null);
    const row = describe({
      weekId, packId: item.packId || item.game, score: item.score, date: item.detectedAt || item.session,
      title: item.title || pack?.title || titles.get(weekId)
        || (weekId && weekId === game?.weekId ? game.displayName : null)
        || (item.historical && !item.packKey && !weekId ? game?.displayName : null),
      local: item,
    }, pack);
    if (!all && !inContext(row, game) && !(item.historical && !item.packKey && !weekId && game)) continue;
    if (item.box === "unscored" || item.description) {
      unscored.push(row);
      continue;
    }
    // Never collapse different attempts just because the score or timestamp matches.
    const match = receipts.get(item.receipt) || keys.get(eventKey(item));
    if (match && match.weekId === weekId) {
      match.local = item;
      continue;
    }
    if (item.historical && item.box === "sent") {
      // Old files without a stable identity are inspectable, never counted twice.
      details.push(row);
      continue;
    }
    row.kind = localKind(item);
    rows.push(row);
  }
  rows.sort((a, b) => (new Date(b.date).getTime() || 0) - (new Date(a.date).getTime() || 0));
  const confirmed = rows.filter(row => row.kind === "official");
  // Score scales are specific to a game. Cross-game summaries only count activity.
  const top = all ? [] : [...confirmed].sort((a, b) => b.score - a.score).slice(0, 3);
  const games = all ? new Set(confirmed.map(row => row.gameId || row.rom || row.title)) : null;
  return {
    status, refreshing: status === "loading" || Boolean(source?.refreshing), checkedAt: source?.checkedAt,
    showProgress: source?.showProgress, archiveProgress: archive?.showProgress, refreshError: source?.refreshError,
    rows, details, unscored, top, best: top[0] || null, latest: confirmed[0],
    confirmed: confirmed.length, games: games?.size, archiveStatus: archive?.status,
    pending: rows.filter(row => row.kind === "pending").length,
    attention: rows.filter(row => row.kind === "attention").length,
  };
}
