/** Docker only: verifies costly requests are rejected before fetching any rows. */
import assert from "node:assert/strict";
import {NextRequest} from "next/server";
import {ApiInputError, withApiRequest} from "../app/api/_utils";
import {GET as getRecentRuns} from "../app/api/getRecentRuns/route";
import {RECENT_RUNS_REQUESTS_PER_MINUTE} from "../app/api/getRecentRuns/rateLimit";
import {proxy} from "../proxy";

async function main() {
    const cases = [
        ["getRunsPaginated", "page=NaN"], ["getRunsPaginated", "pageSize=10001"],
        ["getRunsPaginated", "page=0"],
        ["getPlayerRuns", "uuid=fixture&page=-1"],
        ["getPlayerRuns", "uuid=fixture&page=1000001"],
        ["getPlayerRuns", "uuid=fixture&page=0&pageSize=0"],
        ["getPlayerRuns", new URLSearchParams({uuid: "fixture", page: "0", filters: JSON.stringify(
            Array.from({length: 11}, () => ({column: "nether", operatorValue: "lessThan", value: 90000}))
        )}).toString()],
        ["getRecentRuns", "name=NoFearr1337&limit=1001"],
        ["getRecentTimestamps", "name=NoFearr1337&limit=-1"],
        ["getNPH", "name=NoFearr1337&hours=0"],
        ["getSessionStats", "name=NoFearr1337&hours=invalid"],
        ["getSessionNethers", "name=NoFearr1337&dp=-1"],
        ["getSplitStats", "name=NoFearr1337&split=unknown"],
        ["getCombinedStats", `names=${Array.from({length: 21}, (_, i) => `player${i}`).join(",")}`],
        ["getCombinedNethers", "names=NoFearr1337&maxTime=100000000"],
        ["getLeaderboard", "category=unknown"], ["getFastest", "limit=-1"],
        ["getPBs", `names=${Array.from({length: 101}, (_, i) => `player${i}`).join(",")}`],
    ];
    for (const [endpoint, query] of cases) {
        const {GET} = await import(`../app/api/${endpoint}/route`);
        const response = await GET(new NextRequest(`http://localhost:5050/stats/api/${endpoint}?${query}`));
        assert.equal(response.status, 400, `${endpoint}?${query}`);
    }
    // An invalid query reaches validation without touching the database.
    const recentRuns = new NextRequest("http://localhost:5050/stats/api/getRecentRuns/?limit=1001", {
        headers: {"x-forwarded-for": "192.0.2.22"},
    });
    for (let count = 0; count < RECENT_RUNS_REQUESTS_PER_MINUTE; count++) {
        assert.equal(proxy(recentRuns).status, 200);
        assert.equal((await getRecentRuns(recentRuns)).status, 400);
    }
    for (const response of [proxy(recentRuns), await getRecentRuns(recentRuns)]) {
        assert.equal(response.status, 429);
        assert.ok(Number(response.headers.get("Retry-After")) > 0);
    }
    const request = new NextRequest("http://localhost:5050/stats/api/perf-fixture");
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {release = resolve;});
    const handler = withApiRequest("perf-concurrency-fixture", async () => {
        await waiting;
        return Response.json({ok: true});
    }, {concurrent: 2});
    const first = handler(request), second = handler(request);
    assert.equal((await handler(request)).status, 429);
    release();
    assert.equal((await first).status, 200);
    assert.equal((await second).status, 200);
    assert.equal((await handler(request)).status, 200);
    const failing = withApiRequest("perf-error-fixture", async () => {throw new ApiInputError("invalid");}, {concurrent: 1});
    assert.equal((await failing(request)).status, 400);
    assert.equal((await failing(request)).status, 400);
    console.log(`API limits: ${cases.length} early-validation cases, recent-runs quota, and concurrency/recovery cases passed`);
}

main().then(() => process.exit(0), (error) => {console.error(error); process.exit(1);});
