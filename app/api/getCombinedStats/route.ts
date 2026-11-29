import {NextRequest, NextResponse} from "next/server";
import {
    getCached,
    getCombinedSplitAggregates,
    formatCombinedSplitResponse,
    resolveCombinedPlayerUuids,
} from "@/app/data";
import type {CombinedSplitAggregate} from "@/app/data";
import {integerParam, jsonResponse, listParam, withApiLoadLimit, withApiRequest} from "@/app/api/_utils";

export const GET = withApiRequest("getCombinedStats", async (request: NextRequest) => {
    const params = request.nextUrl.searchParams;
    const names = listParam(params, "names", 20, 64);
    const hours = Math.min(9_999 * 24, integerParam(params, "hours", {defaultValue: 24, min: 1, max: 9_999_999}));
    const hoursBetween = integerParam(params, "hoursBetween", {defaultValue: 6, min: 1, max: 9_999_999});
    const start = integerParam(params, "start", {defaultValue: 0, min: 0, max: Number.MAX_SAFE_INTEGER});

    const resolution = await getCached(
        () => withApiLoadLimit("combinedStats", 2, () => resolveCombinedPlayerUuids(names)),
        "resolveCombinedPlayerUuids",
        names
    );
    if (resolution.unknown.length > 0) {
        return NextResponse.json(
            {error: `Unknown user: ${resolution.unknown[0]}`},
            {status: 404}
        );
    }

    const uuids = resolution.uuids;
    const aggregates = await getCached(
        () => withApiLoadLimit("combinedStats", 2, () => getCombinedSplitAggregates(uuids, hours, hoursBetween, start)),
        "getCombinedSplitAggregates",
        uuids,
        hours,
        hoursBetween,
        start
    ) as CombinedSplitAggregate[];
    return jsonResponse(formatCombinedSplitResponse(aggregates), {cacheSeconds: 5, staleSeconds: 10});
}, {limit: 30, rateLimitNamespace: "combinedStats"});
