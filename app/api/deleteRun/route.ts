import {observeApiRequest} from "@/app/telemetry.server";
import {NextRequest, NextResponse} from "next/server";
import { deleteRun } from "@/app/data";

async function handleRequest(request: NextRequest) {
    const runIds = request.nextUrl.searchParams.getAll("runId");
    const runId = runIds[0] ?? "";
    let apiKey = request.nextUrl.searchParams.get("key") || ""
    if (apiKey !== process.env.DELETE_RUN_KEY) {
        return NextResponse.json({error: "Invalid API Key"}, { status: 401 });
    }
    const categories = request.nextUrl.searchParams.getAll("category");
    const category = categories[0] ?? "any";
    if (categories.length > 1 || (category !== "any" && category !== "aa")) {
        return NextResponse.json({error: "Invalid category"}, {status: 400});
    }
    if (!/^[1-9]\d*$/.test(runId) || !Number.isSafeInteger(Number(runId)) || runIds.length !== 1) {
        return NextResponse.json({error: "Invalid runId"}, {status: 400});
    }
    const deleted = await deleteRun(runId, category)

    return NextResponse.json({success: deleted}, { status: 200 });
}

export const GET = observeApiRequest("deleteRun", handleRequest);
