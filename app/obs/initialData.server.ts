import {readOverlaySnapshot} from './snapshot.server';
import {overlayNameQuery} from './sessionSubscription';

type OverlaySeed = {data: any; at: number};
const MAX_INITIAL_WAIT_MS = 400;

type InitialRuntime = typeof globalThis & {
    __paceStatsInitialOverlayReads?: Map<string, Promise<OverlaySeed | undefined>>;
    __paceStatsInitialOverlayData?: Map<string, {data: OverlaySeed; expiresAt: number}>;
};
const runtime = globalThis as InitialRuntime;
const pending = runtime.__paceStatsInitialOverlayReads ?? new Map<string, Promise<OverlaySeed | undefined>>();
runtime.__paceStatsInitialOverlayReads = pending;
const recent = runtime.__paceStatsInitialOverlayData ?? new Map<string, {data: OverlaySeed; expiresAt: number}>();
runtime.__paceStatsInitialOverlayData = recent;

async function waitForSeed(request: Promise<OverlaySeed | undefined>) {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<undefined>(resolve => {
        timeout = setTimeout(() => resolve(undefined), MAX_INITIAL_WAIT_MS);
    });
    try {
        return await Promise.race([request, deadline]);
    } finally {
        clearTimeout(timeout);
    }
}

/** Seed browser-source HTML without another round trip. Identical simultaneous
 * page loads share a read. Slow reads and overload use the live recovery path. */
export async function initialOverlayData(kind: string, name: string,
    settings: Record<string, number | boolean>, demo: boolean) {
    if (demo) return undefined;
    const params = new URLSearchParams(`${kind.startsWith('combined') ? 'names' : 'name'}=${overlayNameQuery(name)}`);
    params.set('kind', kind);
    for (const [key, value] of Object.entries(settings)) params.set(key, String(value));
    const key = params.toString();
    const cached = recent.get(key);
    if (cached) {
        recent.delete(key);
        if (cached.expiresAt > Date.now()) {recent.set(key, cached);return cached.data;}
    }
    const existing = pending.get(key);
    if (existing) return waitForSeed(existing);
    if (pending.size >= 4) return undefined;
    const request = readOverlaySnapshot(params).then(snapshot => {
        // This short seed cache absorbs page-load bursts. The subsequent live
        // snapshot always reads fresh data and never consumes this cache.
        if (recent.size >= 64) recent.delete(recent.keys().next().value!);
        // A socket read must begin after this seed finished, rather than
        // overlap it, before it may replace the HTML's initial value.
        const seed = {data: snapshot.data, at: Date.now()};
        recent.set(key, {data: seed, expiresAt: Date.now() + 2000});
        return seed;
    }).catch(() => undefined)
        .finally(() => {if (pending.get(key) === request) pending.delete(key);});
    pending.set(key, request);
    return waitForSeed(request);
}
