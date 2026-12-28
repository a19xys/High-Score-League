const crypto = require("node:crypto");
const path = require("node:path");

function hashPart(value, length = 16) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex").slice(0, length);
}

function sanitizeKeyPart(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function derivePlayerKey(session) {
  if (!session?.hasSession) {
    return null;
  }

  if (session.userId) {
    return `user_${sanitizeKeyPart(session.userId) || hashPart(session.userId)}`;
  }

  if (session.email) {
    return `email_${hashPart(session.email.toLowerCase())}`;
  }

  return null;
}

function getPackIdentity(config = {}) {
  const pack = config.pack || {};
  const gameId = pack.gameId || config.gameId || "space-invaders";
  const rom = pack.rom || config.rom || "invaders";
  const weekId = pack.weekId || config.defaultWeekId || "unknown-week";

  return {
    gameId,
    packDir: pack.packRoot || config.packRoot || null,
    packId: pack.packId || null,
    rom,
    webBaseUrl: pack.webBaseUrl || config.webBaseUrl || null,
    weekId,
  };
}

function derivePackKey(config = {}) {
  const identity = getPackIdentity(config);

  if (identity.packId) {
    return `pack_${sanitizeKeyPart(identity.packId) || hashPart(identity.packId)}`;
  }

  if (identity.gameId && identity.rom && identity.weekId) {
    const raw = `${identity.gameId}|${identity.rom}|${identity.weekId}`;
    const readable = sanitizeKeyPart(`${identity.gameId}-${identity.rom}-${identity.weekId}`);
    return `pack_${readable || hashPart(raw)}`;
  }

  return `pack_${hashPart(JSON.stringify(identity))}`;
}

function resolveScopedQueue(config = {}, session = {}) {
  const playerKey = derivePlayerKey(session);

  if (!playerKey) {
    return null;
  }

  const packKey = derivePackKey(config);
  const scopedQueueRoot = path.join(config.userDataDir, "players", playerKey, "packs", packKey);
  const eventsRoot = path.join(scopedQueueRoot, "events");

  return {
    eventsRoot,
    packKey,
    playerKey,
    scopedFailedDir: path.join(eventsRoot, "failed"),
    scopedPendingDir: path.join(eventsRoot, "pending"),
    scopedQueueRoot,
    scopedRejectedDir: path.join(eventsRoot, "rejected"),
    scopedSentDir: path.join(eventsRoot, "sent"),
  };
}

function applyScopedQueue(config, scope) {
  if (!scope) {
    return config;
  }

  return {
    ...config,
    eventsBaseDirAbs: scope.eventsRoot,
    eventsFailedDirAbs: scope.scopedFailedDir,
    eventsPendingDirAbs: scope.scopedPendingDir,
    eventsRejectedDirAbs: scope.scopedRejectedDir,
    eventsSentDirAbs: scope.scopedSentDir,
    eventsSource: "scoped-user-pack",
    // Scoped pending is populated only by whole-file move/rename adoption (or
    // restore), never by a writer holding an open final JSON handle.
    recentEventThresholdMs: 0,
    scopedQueue: scope,
    legacyEventsBaseDirAbs: config.legacyEventsBaseDirAbs || config.eventsBaseDirAbs,
    legacyEventsFailedDirAbs: config.legacyEventsFailedDirAbs || config.eventsFailedDirAbs,
    legacyEventsPendingDirAbs: config.legacyEventsPendingDirAbs || config.eventsPendingDirAbs,
    legacyEventsRejectedDirAbs: config.legacyEventsRejectedDirAbs || config.eventsRejectedDirAbs,
    legacyEventsSentDirAbs: config.legacyEventsSentDirAbs || config.eventsSentDirAbs,
  };
}

module.exports={hashPart,sanitizeKeyPart,derivePlayerKey,getPackIdentity,derivePackKey,resolveScopedQueue,applyScopedQueue};
