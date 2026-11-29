import {NextRequest, NextResponse} from "next/server";
import {
    getCached,
    getCombinedNetherAggregate,
    formatCombinedNetherResponse,
    resolveCombinedPlayerUuids,
} from "@/app/data";
import {integerParam, jsonResponse, listParam, withApiLoadLimit, withApiRequest} from "@/app/api/_utils";

export const GET = withApiRequest("getCombinedNethers", async (request: NextRequest) => {
    const params = request.nextUrl.searchParams;
    const names = listParam(params, "names", 20, 64);
    const hours = Math.min(9_999 * 24, integerParam(params, "hours", {defaultValue: 24, min: 1, max: 9_999_999}));
    const hoursBetween = integerParam(params, "hoursBetween", {defaultValue: 6, min: 1, max: 9_999_999});
    const start = integerParam(params, "start", {defaultValue: 0, min: 0, max: Number.MAX_SAFE_INTEGER});
    const maxTime = integerParam(params, "maxTime", {defaultValue: 99_999_999, min: 1, max: 99_999_999});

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
    const aggregate = await getCached(
        () => withApiLoadLimit("combinedStats", 2, () => getCombinedNetherAggregate(uuids, hours, hoursBetween, start, maxTime)),
        "getCombinedNetherAggregate",
        uuids,
        hours,
        hoursBetween,
        start,
        maxTime
    );
    return jsonResponse(formatCombinedNetherResponse(aggregate), {cacheSeconds: 5, staleSeconds: 10});
}, {limit: 30, rateLimitNamespace: "combinedStats"});
