const test = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { runCompetitionPlayPreflight } = require("../src/competition-play-preflight");
const { createWeekCapabilityCache } = require("../src/competitive-authority-cache");
const { createWeekCapabilitiesService } = require("../src/week-capabilities-service");

async function writeFile(filePath, contents = "") {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await fsp.writeFile(filePath, contents, "utf8");
}

test("Space Invaders visible ACTIVE confirma endpoint, habilita la solicitud de autorización", async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "hsl-competition-launch-"));
  const originalLog = console.log;
  console.log = () => {};
  try {
    const userDataDir = path.join(root, "userData");
    const deployment = { apiVersion: 1, build: "build-a", environment: "production" };
    const connection = { deployment: {}, reachability: "connecting", reachabilityGeneration: 0 };
    const weekCache = createWeekCapabilityCache({ userDataDir });
    await weekCache.initialize();
    await weekCache.remember({ authorityKey: "launcher-api:1", origin: "https://hsl.example" }, {
      checkedAt: "2026-07-31T00:00:00.000Z",
      conclusive: true,
      derivedStatus: "active",
      publicState: "active",
      rawStatus: "active",
      reason: "week-active",
      seasonId: "season-space-invaders",
      seasonStatus: "active",
      weekId: "week-space-invaders",
    });
    const weekService = createWeekCapabilitiesService({
      cache: weekCache,
      fetchImpl: async (_url, init) => {
        const payload = JSON.parse(init.body);
        return new Response(JSON.stringify({
          version: 1,
          build: "build-a",
          environment: "production",
          generatedAt: "2026-08-01T00:00:00.000Z",
          results: payload.requests.map((request) => ({
            requestKey: request.requestKey,
            weekId: request.weekId,
            seasonId: "season-space-invaders",
            seasonStatus: "active",
            derivedStatus: "active",
            publicState: "active", attemptProtocol:1,canPlayCompetition:true,
            rawStatus: "active",
            reason: "week-active",
          })),
        }), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "x-hsl-build": "build-a",
            "x-hsl-environment": "production",
            "x-hsl-launcher-api-version": "1",
          },
        });
      },
      getConnectivityState: () => connection,
      now: () => Date.parse("2026-08-01T00:00:00Z"),
      userDataDir,
    });
    await weekService.initialize();
    weekService.updateContext({ packs: [{ weekId: "week-space-invaders" }], webBaseUrl: "https://hsl.example" });
    const startupGeneration = weekService.getState().generation;
    assert.equal(weekService.getDiagnostics().context.authorityKey, "launcher-api:1");
    assert.equal(weekService.getCapability("week-space-invaders").publicState, "unknown");
    connection.deployment = { ...deployment };
    connection.reachability = "connected";
    connection.reachabilityGeneration = 8;
    weekService.updateDeployment();
    assert.equal(weekService.getState().generation, startupGeneration);
    assert.deepEqual(weekService.getDiagnostics().deployment.metadata, deployment);

    let openings = 0;
    const launcherState = () => {
      const weekCapability = weekService.getCapability("week-space-invaders");
      const competitionReady = weekCapability.canPlayCompetition && weekCapability.currentAuthority === true;
      return {
        competitionAccess: { canPlayCompetition: competitionReady },
        game: { weekId: "week-space-invaders" },
        membership: { effectiveStatus: "member", status: "member" },
        readiness: { canPlayCompetition: competitionReady, canPractice: true },
        selection: { activeInstanceKey: "space-invaders-dev-pack-v2" },
        session: { hasSession: true, userId: "player-a" },
        weekCapability,
      };
    };

    const result = await runCompetitionPlayPreflight({
      ensureFreshCapability: (weekId) => weekService.ensureFreshCapability(weekId),
      getAuthorityContext: () => ({
        authorityKey: "launcher-api:1",
        connected: true,
        origin: "https://hsl.example",
        reachabilityGeneration: 8,
      }),
      getState: async () => launcherState(),
      launch: async () => {
        openings++;
        return {ok:true};
      },
    });

    assert.equal(result.ok, true);
    assert.equal(weekService.getDiagnostics().lastRequest.httpStatus, 200);
    assert.equal(weekService.getDiagnostics().lastRequest.contractCompatible, true);
    assert.deepEqual(weekService.getDiagnostics().lastRequest.healthDeployment, deployment);
    assert.equal(weekService.getCapability("week-space-invaders").publicState, "active");
    assert.equal(openings,1);
  } finally {
    console.log = originalLog;
    await fsp.rm(root, { recursive: true, force: true });
  }
});
