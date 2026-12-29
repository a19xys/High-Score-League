// Read independently of launcher snapshots. A late response must never replace
// the current account's history, even after switching away and back.
export function createScoreReader(store, read) {
  let generation = 0;
  let previousKey = null;
  let refreshedAt = 0;
  return async function refresh(reason) {
    const { data, connectivity } = store.getState();
    const session = data?.session;
    const owner = session?.hasSession && session.userId;
    const status = !owner || session.requiresLogin ? "locked"
      : connectivity?.reachability === "offline" ? "offline"
        : connectivity?.reachability !== "connected" ? "waiting" : "loading";
    const key = JSON.stringify([owner, status, session?.sessionRevision, data?.queue?.lastSuccessAt]);
    if (key === previousKey && reason !== "retry"
        && !(reason === "open" && Date.now() - refreshedAt > 30000)) return;
    previousKey = key;
    const request = ++generation;
    refreshedAt = Date.now();
    store.setState({ playerScores: { owner, status } });
    if (status !== "loading") return;
    let result;
    try {
      result = await read();
    } catch {
      // The local queue remains available even if the request fails.
    }
    if (request !== generation || store.getState().data?.session?.userId !== owner) return;
    const ready = result?.owner === owner && result.status === "ready" && Array.isArray(result.rows);
    store.setState({ playerScores: ready ? result : { owner, status: "unavailable" } });
  };
}

function inContext(row, game, packs) {
  if (game?.weekId) return row.weekId === game.weekId;
  if (!game) return false;
  const pack = packs.find(p => p.weekId && p.weekId === row.weekId);
  return Boolean((game.packId && row.packId === game.packId)
    || (game.gameId && [row.gameId, pack?.gameId].includes(game.gameId))
    || (game.rom && row.rom === game.rom));
}

function eventKey(row) {
  return row.runId && row.candidateId ? JSON.stringify([row.runId, row.candidateId]) : row.duplicateKey;
}

function describe(row, pack) {
  const title = row.title || pack?.title || "Juego sin identificar";
  const week = row.weekNumber || pack?.weekNumber;
  const competition = [row.season || pack?.seasonName, week && `Semana ${week}`].filter(Boolean).join(" · ");
  return { ...row, title, competition };
}

export function scoreSummary(state, all = false) {
  const { game, session, library, queue = {} } = state.data || {};
  const packs = library?.packs || [];
  const byWeek = new Map(packs.filter(pack => pack.weekId).map(pack => [pack.weekId, pack]));
  const byPack = new Map(packs.filter(pack => pack.packId).map(pack => [pack.packId, pack]));
  const source = state.playerScores;
  const identified = game?.weekId || game?.packId || game?.gameId || game?.rom;
  const status = !session?.hasSession || session.requiresLogin ? "locked"
    : !all && !identified ? "unlinked"
    : source?.owner === session.userId ? source?.status || "waiting" : "waiting";
  const history = status === "ready" ? source.rows : [];
  const titles = new Map();
  const receipts = new Map();
  const keys = new Map();
  const rows = [];
  const details = [];
  const unscored = [];
  for (const row of history) {
    if (!all && !inContext(row, game, packs)) continue;
    const official = describe({ ...row, kind: row.valid ? "official" : "invalid" }, byWeek.get(row.weekId));
    if (row.title) titles.set(row.weekId, row.title);
    receipts.set(row.id, official);
    if (eventKey(row)) keys.set(eventKey(row), official);
    rows.push(official);
  }

  const archive = all && state.archivedScores?.owner === session?.userId ? state.archivedScores : null;
  const local = [
    ...(queue.pending?.items || []), ...(queue.failed?.items || []), ...(queue.sent?.items || []),
    ...(queue.unscored || []), ...(all ? queue.otherWeeks || [] : []),
    ...(archive?.archives || []).filter(item => item.packKey !== state.data.scope?.packKey),
  ];
  for (const item of local) {
    const weekId = item.weekId || (!item.packKey && game?.weekId) || null;
    const pack = byPack.get(item.packId || item.game) || byWeek.get(weekId);
    const row = describe({
      weekId, packId: item.packId || item.game, score: item.score, date: item.detectedAt || item.session,
      title: item.title || pack?.title || titles.get(weekId)
        || (weekId && weekId === game?.weekId ? game.displayName : null)
        || (item.historical && typeof item.game === "string" && item.game.includes(" ") ? item.game : null),
      local: item,
    }, pack);
    if (!all && !inContext(row, game, packs) && !(item.historical && !weekId)) continue;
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
    row.kind = item.box === "sent" ? "sent"
      : item.box === "failed" || item.historical || item.ok === false ? "attention" : "pending";
    rows.push(row);
  }
  rows.sort((a, b) => (new Date(b.date).getTime() || 0) - (new Date(a.date).getTime() || 0));
  const confirmed = rows.filter(row => row.kind === "official");
  // Score scales are specific to a game. Cross-game summaries only count activity.
  const top = all ? [] : [...confirmed].sort((a, b) => b.score - a.score).slice(0, 3);
  const games = all ? new Set(confirmed.map(row => row.gameId || row.rom || row.title)) : null;
  return {
    status, rows, details, unscored, top, best: top[0] || null, latest: confirmed[0],
    confirmed: confirmed.length, games: games?.size, archiveStatus: archive?.status,
    pending: rows.filter(row => row.kind === "pending").length,
    attention: rows.filter(row => ["attention", "invalid"].includes(row.kind)).length,
  };
}
