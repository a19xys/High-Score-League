const { executeCanonicalAuthenticatedRequest } = require("./authenticated-request");
const { executeRemoteRequest } = require("./remote-request");

// The same authenticated PostgREST resource used by the web profile. Own rows
// include frozen scores and invalidations. Only valid submissions count.
const columns = [
  "id,player_id,score,is_valid,submitted_at,week_id,duplicate_key,launcher_pack_id,rom_name",
  "competition_run_id,competition_candidate_id",
  "week:weeks!week_id(game_id,week_number,game:games!game_id(title),season:seasons!season_id(name))",
].join(",");

function projectScore(row, owner) {
  if (!row?.id || !row.week_id || row.player_id !== owner || typeof row.is_valid !== "boolean"
      || !Number.isSafeInteger(row.score) || row.score < 0 || !Number.isFinite(Date.parse(row.submitted_at))) {
    throw Error("Invalid score response");
  }
  return {
    id: row.id,
    weekId: row.week_id,
    gameId: row.week?.game_id,
    title: row.week?.game?.title,
    weekNumber: row.week?.week_number,
    season: row.week?.season?.name,
    packId: row.launcher_pack_id,
    rom: row.rom_name,
    duplicateKey: row.duplicate_key,
    runId: row.competition_run_id,
    candidateId: row.competition_candidate_id,
    score: row.score,
    date: row.submitted_at,
    valid: row.is_valid,
  };
}

async function readPlayerScores({ config, owner, resolveSession, signal, fetchImpl }) {
  const unavailable = { owner, status: "unavailable" };
  if (!owner || !config.supabaseUrl || !config.supabaseAnonKey) return unavailable;
  try {
    const result = await executeCanonicalAuthenticatedRequest({
      resolveSession,
      async execute({ accessToken, sessionResult }) {
        if (sessionResult.storedSession.user?.id !== owner) throw Error("Account changed");
        async function read(table, parameters) {
          const url = new URL("/rest/v1/" + table, config.supabaseUrl);
          url.search = new URLSearchParams(parameters);
          return executeRemoteRequest({
            url: url.href, signal, fetchImpl,
            init: { headers: {
              apikey: config.supabaseAnonKey,
              Authorization: "Bearer " + accessToken,
              Prefer: "count=exact",
            } },
          });
        }
        // Never derive a personal best from a truncated PostgREST response.
        const rows = new Map();
        let total;
        do {
          const page = await read("submissions", {
            select: columns, player_id: "eq." + owner, order: "submitted_at.desc,id.desc",
            limit: "500", offset: String(rows.size),
          });
          if (!page.response?.ok) return page;
          const range = page.response.headers.get("content-range");
          const match = /^(?:\*|([0-9]+)-([0-9]+))\/([0-9]+)$/.exec(range);
          const items = JSON.parse(page.bodyText);
          if (!match || !Array.isArray(items)) throw Error("Incomplete scores");
          total ??= Number(match[3]);
          if (total !== Number(match[3]) || (total && (!items.length || Number(match[1]) !== rows.size
              || Number(match[2]) !== rows.size + items.length - 1))) throw Error("Scores changed");
          for (const item of items) {
            const row = projectScore(item, owner);
            if (rows.has(row.id)) throw Error("Scores changed");
            rows.set(row.id, row);
          }
        } while (rows.size < total);
        if (rows.size !== total) throw Error("Incomplete scores");
        if (!total) {
          // A profile hidden by RLS must not look like a new player.
          const profile = await read("profiles", { select: "id", id: "eq." + owner, anonymized_at: "is.null" });
          if (!profile.response?.ok) return profile;
          if (JSON.parse(profile.bodyText)?.[0]?.id !== owner) throw Error("Inactive profile");
        }
        return { rows: [...rows.values()] };
      },
    });
    if (signal?.aborted || !result.requestResult?.rows) return unavailable;
    return { owner, status: "ready", rows: result.requestResult.rows };
  } catch {
    return unavailable;
  }
}

module.exports = { readPlayerScores };
