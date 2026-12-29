// PaceStats runs under /stats, while UserService is mounted at the domain root.
const base = process.env.NEXT_PUBLIC_PROFILE_API || "https://paceman.gg/api/us";
export const blankAvatar = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

export function playerId(uuid?: string | null) {
    if (!uuid || !/^(?:[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i.test(uuid)) return;
    return uuid.replaceAll("-", "").toLowerCase();
}

type Profile = {id: string; username: string | null; texture: string | null; pending: boolean};

export function headUrl(profile?: Profile) {
    const texture = profile?.texture;
    return texture && /^[a-f0-9]{40,64}$/.test(texture) ? `${base}/heads/${texture}.png` : undefined;
}

export function fallbackHead(id: string) {
    return `https://mc-api.io/render/FACE/${id}?size=8`;
}

async function fetchProfiles(ids: string[], live: boolean, timeout = 3000) {
    const response = await fetch(`${base}/profiles?ids=${ids.join(",")}&live=${live ? 1 : 0}`, {
        signal: AbortSignal.timeout(timeout), cache: "no-store",
    });
    if (!response.ok) throw new Error(`Profile request failed (${response.status})`);
    const profiles: Profile[] = await response.json();
    return new Map(profiles.map(profile => [profile.id, profile]));
}

// Metadata and the public name lookup run server-side. An unavailable profile
// must not block delivery of the underlying stats or poison a cache.
export async function lookupProfile(uuid: string, timeout?: number) {
    const id = playerId(uuid);
    if (!id) return;
    try {
        return (await fetchProfiles([id], false, timeout)).get(id);
    } catch {
        return undefined;
    }
}

export async function profileIcon(uuid: string) {
    const id = playerId(uuid);
    if (!id) return "/stats/jojoe7sadpag.ico";
    return headUrl(await lookupProfile(id, 800)) ?? fallbackHead(id);
}

// SWR caches each UUID independently. Coalesce concurrent rows into requests
// within the service's 50-player limit and keep live priority separate.
export function batchLookup(live: boolean) {
    const pending = new Map<string, Promise<Profile>>();
    let timer: ReturnType<typeof setTimeout>;
    let queued: Array<{id: string; resolve: (profile: Profile) => void; reject: (error: unknown) => void}> = [];

    async function flush() {
        clearTimeout(timer);
        const batch = queued;
        queued = [];
        try {
            const profiles = await fetchProfiles(batch.map(item => item.id), live);
            for (const item of batch) {
                const profile = profiles.get(item.id);
                if (profile) item.resolve(profile);
                else item.reject(new Error("Missing player profile"));
            }
        } catch (error) {
            for (const item of batch) item.reject(error);
        } finally {
            for (const item of batch) pending.delete(item.id);
        }
    }

    return (id: string) => {
        const existing = pending.get(id);
        if (existing) return existing;
        const request = new Promise<Profile>((resolve, reject) => queued.push({id, resolve, reject}));
        pending.set(id, request);
        if (queued.length === 1) timer = setTimeout(flush, 20);
        if (queued.length === 50) void flush();
        return request;
    };
}
