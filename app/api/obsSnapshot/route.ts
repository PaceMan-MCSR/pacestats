import {observeApiRequest} from "@/app/telemetry.server";
import {NextRequest, NextResponse} from "next/server";
import {ApiInputError, hasValidApiKey, validationErrorResponse} from "@/app/api/_utils";
import {obsNetherRevisionsEnabled, OverlaySnapshotError, probeOverlayNetherRevisions, readOverlaySnapshot} from "@/app/obs/snapshot.server";

const noStore = {"Cache-Control": "private, no-store"};

const failure = (error: string, status: number, retry = false) => NextResponse.json({error}, {
    status,
    headers: retry ? {...noStore, "Retry-After": "1"} : noStore,
});

/** Internal WS broker projection. Browser clients never receive its credential. */
async function handleRequest(request: NextRequest) {
    // Authenticate before allocating rate-limit buckets or checking out SQL.
    if (!hasValidApiKey(request, process.env.WS_TOKEN)) return failure("Unauthorized", 401);
    try {
        return NextResponse.json(await readOverlaySnapshot(request.nextUrl.searchParams, {
            quiet: request.headers.get("x-obs-quiet") === "1",
            nphQuiet: request.headers.get("x-obs-nph-quiet") === "1",
        }), {headers: noStore});
    } catch (error) {
        if (error instanceof ApiInputError) return validationErrorResponse(error)!;
        if (error instanceof OverlaySnapshotError) return failure(error.message, error.status, error.status === 429);
        console.error("Unable to read OBS snapshot:", error);
        return failure("Overlay data is temporarily unavailable", 503, true);
    }
}

export const GET = observeApiRequest("obsSnapshot", handleRequest);

const MAX_PROBE_BYTES = 64 * 1024;
const MAX_PROBE_PLAYERS = 128;

async function readProbePlayers(request: NextRequest) {
    if (Number(request.headers.get("content-length")) > MAX_PROBE_BYTES) throw new ApiInputError("Revision probe is too large");
    if (!request.body) throw new ApiInputError("Missing revision probe");
    const reader = request.body.getReader();
    const buffer = new Uint8Array(MAX_PROBE_BYTES);
    let length = 0;
    try {
        while (true) {
            const {value, done} = await reader.read();
            if (done) break;
            if (length + value.byteLength > MAX_PROBE_BYTES) throw new ApiInputError("Revision probe is too large");
            buffer.set(value, length);
            length += value.byteLength;
        }
    } finally {
        await reader.cancel().catch(() => undefined);
    }

    let body: unknown;
    try {
        body = JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(buffer.subarray(0, length)));
    } catch {
        throw new ApiInputError("Revision probe must be valid JSON");
    }
    if (!body || typeof body !== "object" || !("players" in body) || !Array.isArray(body.players)
        || body.players.length < 1 || body.players.length > MAX_PROBE_PLAYERS) {
        throw new ApiInputError(`Revision probe requires 1 to ${MAX_PROBE_PLAYERS} players`, "players");
    }
    return body.players.map((player: unknown) => {
        if (!player || typeof player !== "object" || !("name" in player) || typeof player.name !== "string"
            || player.name.length > 64 || !player.name.trim() || !("uuid" in player) || typeof player.uuid !== "string"
            || !/^[A-Za-z0-9_-]{1,36}$/.test(player.uuid)) {
            throw new ApiInputError("Revision probe players must have a valid name and UUID", "players");
        }
        const includeNph = "includeNph" in player ? player.includeNph : false;
        if (typeof includeNph !== "boolean") throw new ApiInputError("Revision probe includeNph must be boolean", "players");
        return {name: player.name.trim(), uuid: player.uuid, includeNph};
    });
}

export const POST = observeApiRequest("obsSnapshotRevisions", async (request: NextRequest) => {
    if (!hasValidApiKey(request, process.env.WS_TOKEN)) return failure("Unauthorized", 401);
    if (!obsNetherRevisionsEnabled()) return failure("Overlay revisions are unavailable", 503);
    try {
        return NextResponse.json(await probeOverlayNetherRevisions(await readProbePlayers(request)), {headers: noStore});
    } catch (error) {
        if (error instanceof ApiInputError) return validationErrorResponse(error)!;
        if (error instanceof OverlaySnapshotError) return failure(error.message, error.status, error.status === 429);
        return failure("Overlay revisions are temporarily unavailable", 503, true);
    }
});
