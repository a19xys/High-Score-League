const { isRemotePackId } = require("./pack-deeplink");

const PACK_REVISION_STATUSES = Object.freeze({
  CURRENT: "current",
  OUTDATED: "outdated",
  CURRENT_UNVERIFIED: "current-unverified",
  UNKNOWN: "unknown",
});

function isRevisionManagedPack(pack = {}) {
  const capture = pack.contract?.capture;
  return pack.packVersion === 2 && pack.contract?.version === 2 && !pack.errors?.length
    && pack.contract.mame?.profiles?.competition?.integrity?.version === 1
    && capture?.mode === "plugin" && (!capture.pluginName || capture.pluginName === "hsl-score") && Boolean(capture.adapter)
    && capture.automatic?.version === 1 && Boolean(capture.automatic.strategy);
}

function derivePackRevisionStatus(input = {}) {
  const revisionManaged = input.revisionManaged === true || isRevisionManagedPack(input.pack || {});
  if (!revisionManaged) {
    return Object.freeze({
      publishedPackId: null,
      publishedPackKnown: false,
      reason: "not-revision-managed",
      revisionManaged: false,
      status: PACK_REVISION_STATUSES.UNKNOWN,
    });
  }

  const capability = input.capability || {};
  const publishedPackKnown = Object.hasOwn(capability, "publishedPackId")
    && (capability.publishedPackId === null || isRemotePackId(capability.publishedPackId));
  const authorityConfirmed = input.authorityConfirmed === true
    || capability.currentConclusive === true;
  const localPackId = input.localPackId || input.pack?.packId || null;
  const publishedPackId = publishedPackKnown ? capability.publishedPackId : null;

  if (input.installationVerified !== true) {
    return Object.freeze({
      publishedPackId, publishedPackKnown, reason: "installation-unverified",
      revisionManaged: true, status: PACK_REVISION_STATUSES.UNKNOWN,
    });
  }
  if (!authorityConfirmed || !publishedPackKnown || !isRemotePackId(publishedPackId)) {
    return Object.freeze({
      publishedPackId,
      publishedPackKnown,
      reason: "currentness-unconfirmed",
      revisionManaged: true,
      status: PACK_REVISION_STATUSES.UNKNOWN,
    });
  }
  if (publishedPackId !== localPackId) {
    return Object.freeze({
      publishedPackId,
      publishedPackKnown: true,
      reason: "published-pack-differs",
      revisionManaged: true,
      status: PACK_REVISION_STATUSES.OUTDATED,
    });
  }
  const provenanceVerified = input.provenanceVerified === true || input.provenanceMode === "remote_verified";
  return Object.freeze({
    publishedPackId,
    publishedPackKnown: true,
    reason: provenanceVerified ? "current-verified" : "current-provenance-unverified",
    revisionManaged: true,
    status: provenanceVerified
      ? PACK_REVISION_STATUSES.CURRENT
      : PACK_REVISION_STATUSES.CURRENT_UNVERIFIED,
  });
}

module.exports = {
  PACK_REVISION_STATUSES,
  derivePackRevisionStatus,
  isRevisionManagedPack,
};
