/** Exercise the optional internal nether revision protocol without SQL writes. */
import assert from "node:assert/strict";
import {NextRequest} from "next/server";
import {getCached} from "../app/data";
import {GET, POST} from "../app/api/obsSnapshot/route";

async function main() {
    const pool = (globalThis as typeof globalThis & {__paceStatsDbPool: any}).__paceStatsDbPool;
    const original = pool.getConnection;
    const originalToken = process.env.WS_TOKEN;
    const originalEnabled = process.env.OBS_NETHER_REVISIONS;
    const originalNphEnabled = process.env.OBS_NPH_REVISIONS;
    process.env.WS_TOKEN = "local-nether-revision";
    const url = "http://localhost/stats/api/obsSnapshot/";
    const headers = {authorization: "Bearer local-nether-revision"};
    const get = (query: string, quiet = true, nphQuiet = false) => GET(new NextRequest(`${url}?${query}`, {
        headers: {...headers, ...(quiet ? {"x-obs-quiet": "1"} : {}), ...(nphQuiet ? {"x-obs-nph-quiet": "1"} : {})},
    }));
    const post = (body: unknown, authorized = true) => POST(new NextRequest(url, {
        method: "POST", headers: authorized ? headers : {}, body: JSON.stringify(body),
    }));
    const uuid = "obs-nether-revision-fixture";
    const emptyUuid = "obs-nether-empty";
    const epoch = "00000000-0000-0000-0000-000000000001";
    const revision = "00000000-0000-0000-0000-000000000002";
    const trackerEpoch = "00000000-0000-0000-0000-000000000003";
    const trackerRevision = "00000000-0000-0000-0000-000000000004";
    const now = Math.floor(Date.now() / 1000);
    const players = [{name: "RevisionFixture", uuid}, {name: "RevisionFixture", uuid: emptyUuid},
        {name: "EmptyFixture", uuid: emptyUuid}, {name: "UnknownFixture", uuid}];
    const query = "kind=nethers&name=RevisionFixture&hours=24&hoursBetween=2&nph=false&liveOnly=true";
    const nphQuery = query.replace("nph=false", "nph=true");
    const mixed = [...players, {...players[0], includeNph: true}, {...players[2], includeNph: true}];
    const calls: {sql: string; values: unknown[]; checkout: number}[] = [];
    let checkouts = 0;
    let marker = true;
    let migrated = true;
    let trackerMigrated = true;
    let trackerRows = [now - 5_400, now - 9_000, now - 21_600];
    pool.getConnection = async () => {
        const checkout = ++checkouts;
        return {
            release() {},
            async execute({sql}: {sql: string}, values: unknown[]) {
                calls.push({sql, values, checkout});
                if (sql.includes("FROM obs_nether_revisions")) {
                    assert.match(sql, /@@session\.time_zone = '\+00:00'/);
                    if (!migrated) throw Object.assign(new Error("Fixture table missing"), {code: "ER_NO_SUCH_TABLE"});
                    const rows = marker ? [{uuid: "", token: epoch, tracker: 0}, {uuid, token: revision, tracker: 0}] : [];
                    if (sql.includes("FROM obs_nph_revisions")) {
                        if (!trackerMigrated) throw Object.assign(new Error("Tracker fixture table missing"), {code: "ER_NO_SUCH_TABLE"});
                        rows.push({uuid: "", token: trackerEpoch, tracker: 1}, {uuid, token: trackerRevision, tracker: 1});
                    }
                    return [rows, []];
                }
                if (values[0] === emptyUuid) return [[], []];
                if (sql.includes("FROM nethers")) {
                    return [trackerRows.slice(0, Number(values.at(-1))).map(time => ({
                        time, nether: 100_000, wallTime: 2_000, playTime: 1_000, enters: 1, resets: 1, totalResets: 1,
                    })), []];
                }
                return [[{nether: 100_000, time: now}, {nether: 200_000, time: now - 1_800},
                    {nether: 400_000, time: now - 10_800}], []];
            },
        };
    };
    try {
        await getCached(async () => ({uuid, nick: "RevisionFixture"}), "getAllNamesByNick", "RevisionFixture");
        await getCached(async () => ({uuid: emptyUuid, nick: "EmptyFixture"}), "getAllNamesByNick", "EmptyFixture");
        await getCached(async () => null, "getAllNamesByNick", "UnknownFixture");
        await getCached(async () => null, "getAllNamesByTwitch", "UnknownFixture");
        process.env.OBS_NETHER_REVISIONS = "false";
        assert.equal((await post({players}, false)).status, 401);
        assert.equal((await post({players})).status, 503);
        assert.equal(calls.length, 0);
        assert.equal((await (await get(query)).json()).quiet, undefined);
        process.env.OBS_NETHER_REVISIONS = "true";
        assert.equal((await (await get(query, false)).json()).quiet, undefined);
        assert.equal(calls.length, 2);

        const eligible = await get(query);
        assert.equal(eligible.status, 200);
        assert.deepEqual(await eligible.json(), {
            data: {count: 2, avg: "2:30", rnph: 0, uuid},
            uuids: [uuid],
            quiet: {epoch, revision, expiresAt: (now - 1_800 + 86_400) * 1_000 + 1},
        });
        assert.match(calls[2].sql, /obs_nether_revisions/);
        assert.match(calls[3].sql, /twitch IS NOT NULL/);
        assert.equal(calls[2].checkout, calls[3].checkout);
        const empty = await get("kind=nethers&name=EmptyFixture&nph=false");
        assert.deepEqual(await empty.json(), {
            data: {count: 0, avg: "0:00", rnph: 0, uuid: emptyUuid},
            uuids: [emptyUuid],
            quiet: {epoch, revision: "0", expiresAt: null},
        });

        assert.equal((await POST(new NextRequest(url, {method: "POST", headers, body: "{"}))).status, 400);
        assert.equal((await post({players: [{name: "RevisionFixture", uuid: "bad!uuid"}]})).status, 400);
        assert.equal((await post({players: [{name: 123, uuid}]})).status, 400);
        assert.equal((await post({players: [{...players[0], includeNph: "true"}]})).status, 400);
        assert.equal((await post({players: Array(129).fill(players[0])})).status, 400);
        assert.equal((await post({players: [{name: "x".repeat(65_536), uuid}]})).status, 400);
        const before = calls.length;
        assert.deepEqual(await (await post({players})).json(), {epoch, nphEpoch: null, revisions: [revision, null, "0", null]});
        assert.equal(calls.length - before, 1);
        assert.deepEqual(calls[before].values, ["", uuid, emptyUuid]);

        process.env.OBS_NPH_REVISIONS = "false";
        const disabledTracker = calls.length;
        const regularNph = await (await get(nphQuery, true, true)).json();
        assert.equal(regularNph.quiet, undefined);
        assert.equal(calls.length - disabledTracker, 2);
        process.env.OBS_NPH_REVISIONS = "true";
        const oldBroker = calls.length;
        assert.deepEqual(await (await get(nphQuery)).json(), regularNph);
        assert.equal(calls.length - oldBroker, 2);
        assert.equal(regularNph.data.rnph, 1200);

        const nphEpoch = `${epoch}:${trackerEpoch}`;
        const nphToken = `${revision}:${trackerRevision}`;
        const nphStart = calls.length;
        assert.deepEqual(await (await get(nphQuery, true, true)).json(), {
            ...regularNph,
            quiet: {epoch: nphEpoch, revision: nphToken, expiresAt: (now - 9_000 + 86_400 + 1) * 1_000},
        });
        assert.equal(calls.length - nphStart, 3);
        assert.equal(new Set(calls.slice(nphStart).map(call => call.checkout)).size, 1);
        assert.match(calls[nphStart + 2].sql, /pace.twitch IS NOT NULL/);

        const beforeMixed = calls.length;
        const mixedResult = {epoch, nphEpoch, revisions: [revision, null, "0", null, nphToken, "0:0"]};
        assert.deepEqual(await (await post({players: mixed})).json(), mixedResult);
        assert.equal(calls.length - beforeMixed, 1);
        assert.match(calls[beforeMixed].sql, /UNION ALL/);
        assert.deepEqual(calls[beforeMixed].values, ["", uuid, emptyUuid, "", uuid, emptyUuid]);

        trackerRows = [];
        const withoutTracker = await (await get(nphQuery, true, true)).json();
        assert.equal(withoutTracker.data.rnph, 0);
        assert.equal(withoutTracker.quiet.expiresAt, (now - 1_800 + 86_400) * 1_000 + 1);
        trackerRows = Array.from({length: 10_001}, (_, index) => now - 4_000 - index);
        const capped = await (await get(nphQuery.replace("hoursBetween=2&", "hoursBetween=24&"), true, true)).json();
        assert.equal(capped.data.rnph, 1200);
        assert.equal(capped.quiet.expiresAt, (now - 4_000 - 9_999 + 86_400 + 1) * 1_000);

        trackerMigrated = false;
        assert.equal((await (await get(nphQuery, true, true)).json()).quiet, undefined);
        assert.deepEqual(await (await post({players: mixed})).json(), {
            epoch, nphEpoch: null, revisions: [revision, null, "0", null, null, null],
        });
        marker = false;
        assert.equal((await (await get(query)).json()).quiet, undefined);
        assert.deepEqual(await (await post({players})).json(), {epoch: null, nphEpoch: null, revisions: [null, null, null, null]});
        migrated = false;
        assert.equal((await (await get(query)).json()).quiet, undefined);
        assert.equal((await post({players})).status, 503);
    } finally {
        pool.getConnection = original;
        if (originalToken === undefined) delete process.env.WS_TOKEN;
        else process.env.WS_TOKEN = originalToken;
        if (originalEnabled === undefined) delete process.env.OBS_NETHER_REVISIONS;
        else process.env.OBS_NETHER_REVISIONS = originalEnabled;
        if (originalNphEnabled === undefined) delete process.env.OBS_NPH_REVISIONS;
        else process.env.OBS_NPH_REVISIONS = originalNphEnabled;
    }
    console.log("OBS nether revisions pass auth, mixed probes, capped NPH and live-only parity, expiry across gaps, and legacy fallback");
}

main().then(() => process.exit(0), error => {console.error(error); process.exit(1);});
