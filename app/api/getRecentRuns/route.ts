import {NextRequest, NextResponse} from "next/server";
import {integerParam, jsonResponse, stringParam, withApiRequest} from "@/app/api/_utils";
import {RECENT_RUNS_REQUESTS_PER_MINUTE} from "./rateLimit";
import {
    getCached,
    getAllNamesByNick,
    getAllNamesByTwitch,
    getCachedRecentPlayerRuns,
} from "@/app/data";

const lifetimeHours = 9_999_999;

export const GET = withApiRequest("getRecentRuns", async (request: NextRequest) => {
    const params = request.nextUrl.searchParams;
    const name = stringParam(params, "name", {required: true, maxLength: 64});
    const hours = Math.min(lifetimeHours, integerParam(params, "hours", {defaultValue: lifetimeHours, min: 1}));
    const hoursBetween = Math.min(lifetimeHours, integerParam(params, "hoursBetween", {defaultValue: lifetimeHours, min: 1}));
    const limit = integerParam(params, "limit", {defaultValue: 10, min: 1, max: 1_000});
    const player = await getCached(getAllNamesByNick, "getAllNamesByNick", name)
        ?? await getCached(getAllNamesByTwitch, "getAllNamesByTwitch", name);
    if (player === null) return NextResponse.json({error: "Unknown user"}, {status: 404});

    const days = Math.ceil(hours / 24);
    const runs = await getCachedRecentPlayerRuns(player.uuid, days, limit);
    const cutoff = Date.now() / 1_000 - 3_600 * hours;
    const gap = 3_600 * hoursBetween;
    const response = [];
    let lastTime = 0;
    for (const run of runs) {
        if (run.time < cutoff || (lastTime > 0 && lastTime - run.time > gap)) break;
        response.push(run);
        lastTime = run.time;
    }

    return jsonResponse(response, {cacheSeconds: 5, staleSeconds: 10});
}, {limit: RECENT_RUNS_REQUESTS_PER_MINUTE});
