'use client';

import {useEffect, useState, type ComponentPropsWithoutRef} from "react";
import useSWR from "swr";
import {batchLookup, blankAvatar, fallbackHead, headUrl, playerId} from "@/app/playerProfiles";

const lookup = batchLookup(false);
const liveLookup = batchLookup(true);

type Props = Omit<ComponentPropsWithoutRef<"img">, "src" | "onError"> & {
    uuid?: string | null;
    live?: boolean;
    alt: string;
};

export default function PlayerHead({uuid, live = false, alt, ...props}: Props) {
    const id = playerId(uuid);
    const {data, error} = useSWR(id ? ["player-profile", id, live] as const : null,
        ([, key, active]) => (active ? liveLookup : lookup)(key), {
            refreshInterval: profile => profile?.pending ? 5000 : live ? 60_000 : 900_000,
            errorRetryInterval: 30_000,
        });
    const [failed, setFailed] = useState<string>();
    useEffect(() => {
        if (!failed) return;
        const retry = setTimeout(() => setFailed(undefined), 30_000);
        return () => clearTimeout(retry);
    }, [failed]);
    const src = headUrl(data);
    const fallback = id && (data || error) ? fallbackHead(id) : blankAvatar;

    // The transparent pixel reserves the row until the first batch resolves.
    // eslint-disable-next-line @next/next/no-img-element
    return <img {...props} alt={alt} data-player-id={id} referrerPolicy="no-referrer"
        src={src && failed !== src ? src : fallback}
        onError={() => { if (src) setFailed(src); }}/>;
}
