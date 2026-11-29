/** Docker fixture verification for API regressions from the Sentry review. */
import assert from "node:assert/strict";
import {NextRequest} from "next/server";
import type Redis from "ioredis";
import {GET as combinedNethers} from "../app/api/getCombinedNethers/route";
import {GET as combinedStats} from "../app/api/getCombinedStats/route";
import {GET as leaderboard} from "../app/api/getLeaderboard/route";
import {GET as pbs} from "../app/api/getPBs/route";
import {GET as recentRuns} from "../app/api/getRecentRuns/route";
import {POST as submit} from "../app/api/submitStats/route";
import {getAllUsers, getCached} from "../app/data";

const runtime = globalThis as typeof globalThis & {__paceStatsDbPool: any; __paceStatsRedis: Redis};
const request = (path: string, init?: ConstructorParameters<typeof NextRequest>[1]) =>
    new NextRequest(`http://localhost/stats/api/${path}`, init);

async function verifyLoadLimits() {
    const redis = runtime.__paceStatsRedis;
    const original = redis.call.bind(redis);
    let reads = 0;
    let start!: () => void;
    let release!: () => void;
    const waitingForColdLoads = new Promise<void>(resolve => {start = resolve;});
    const coldLoad = new Promise<void>(resolve => {release = resolve;});
    redis.call = (async (...args: string[]) => {
        if (args[0] !== "JSON.GET" || args[1] !== "leaderboards:30day") return (original as any)(...args);
        reads++;
        if (reads === 5) start();
        if (reads > 1) await coldLoad;
        return JSON.stringify([{qty: 100}]);
    }) as typeof redis.call;
    try {
        const defaultBoard = await leaderboard(request("getLeaderboard"));
        assert.equal(defaultBoard.status, 200);
        const coldBoards = [11, 12, 13, 14].map(limit => leaderboard(request(`getLeaderboard?limit=${limit}`)));
        await waitingForColdLoads;
        const joined = leaderboard(request("getLeaderboard?limit=11"));
        const warm = await leaderboard(request("getLeaderboard?days=10000&category=&type="));
        assert.equal(warm.status, 200);
        assert.deepEqual(await warm.json(), await defaultBoard.json());
        const busy = await leaderboard(request("getLeaderboard?limit=15"));
        assert.equal(busy.status, 429);
        assert.equal(busy.headers.get("Retry-After"), "1");
        assert.equal((await leaderboard(request("getLeaderboard?category=invalid"))).status, 400);
        release();
        assert.deepEqual((await Promise.all([...coldBoards, joined])).map(response => response.status), [200, 200, 200, 200, 200]);
        assert.equal(reads, 5);
    } finally {
        release();
        redis.call = original;
    }

    const responses = await Promise.all(Array.from({length: 6}, (_, index) =>
        index % 2 ? combinedNethers(request("getCombinedNethers")) : combinedStats(request("getCombinedStats"))));
    assert.ok(responses.every(response => response.status === 200));
}

async function verifyRecentRunsAndPbs() {
    const historical = await recentRuns(request("getRecentRuns?name=Eryk_Gamer&limit=1"));
    assert.equal(historical.status, 200);
    const rows = await historical.json();
    assert.equal(rows.length, 1);
    assert.ok(rows[0].time < Date.now() / 1_000 - 90 * 86_400);
    const legacyHours = await recentRuns(request("getRecentRuns?name=Eryk_Gamer&limit=1&hours=99999999&hoursBetween=99999999"));
    assert.equal(legacyHours.status, 200);
    assert.deepEqual(await legacyHours.json(), rows);
    assert.equal((await recentRuns(request("getRecentRuns?name=Eryk_Gamer&hours=-1"))).status, 400);

    await getCached(getAllUsers, "getAllUsers");
    const pool = runtime.__paceStatsDbPool;
    const acquire = pool.getConnection.bind(pool);
    let checkouts = 0;
    pool.getConnection = () => {checkouts++; return acquire();};
    try {
        const response = await pbs(request("getPBs"));
        assert.equal(response.status, 200);
        const records = await response.json();
        assert.ok(records.length > 500, "fixture must exceed the old timestamp batch size");
        assert.equal(checkouts, 1);
        assert.deepEqual(await (await pbs(request("getPBs"))).json(), records);
        assert.equal(checkouts, 1);
    } finally {
        pool.getConnection = acquire;
    }
}

async function verifySubmit() {
    const fixtureRequest = () => request("submitStats", {method: "POST", body: JSON.stringify({
        accessKey: "local-test-key", gameData: JSON.stringify({worldId: "fixture", gameVersion: "1.16.1", category: "ANY"}),
        wallTime: 1, playTime: 1, seedsPlayed: 1, resets: 1, totalResets: 1,
    })});
    const originalFetch = globalThis.fetch;
    const pool = runtime.__paceStatsDbPool;
    const acquire = pool.getConnection.bind(pool);
    let status = 503, verifierCalls = 0, worldLookups = 0;
    globalThis.fetch = async () => {
        verifierCalls++;
        return status === 200 ? Response.json({uuid: "0076c6b4-e9b0-4ef5-958e-b7cf8bc266a4"}) : new Response(null, {status});
    };
    pool.getConnection = async () => ({
        release() {},
        async execute({sql}: {sql: string}) {
            if (sql.startsWith("SELECT id FROM pace")) return [++worldLookups === 1 ? [] : [{id: 1}], []];
            assert.match(sql, /INSERT INTO nethers/);
            return [{affectedRows: 0}, []];
        },
    });
    try {
        const unavailable = await submit(fixtureRequest());
        assert.equal(unavailable.status, 503);
        assert.equal(unavailable.headers.get("Retry-After"), "3");
        status = 401;
        assert.equal((await submit(fixtureRequest())).status, 401);
        status = 200;
        const submissions = await Promise.all(Array.from({length: 3}, () => submit(fixtureRequest())));
        assert.ok(submissions.every(response => response.status === 200));
        assert.equal(verifierCalls, 3);
        assert.equal(worldLookups, 2);
    } finally {
        globalThis.fetch = originalFetch;
        pool.getConnection = acquire;
    }
}

async function main() {
    await verifyLoadLimits();
    await verifyRecentRunsAndPbs();
    await verifySubmit();
    console.log("API regressions passed for cached concurrency, recent runs, PB checkouts, and submission retries");
}

main().then(() => process.exit(0), error => {console.error(error); process.exit(1);});
