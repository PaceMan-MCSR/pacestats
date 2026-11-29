'use client';

import {useEffect, useRef} from 'react';

export type TwitchPlayerHandle = Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & {
    seek: (seconds: number) => void;
};

type TwitchPlayerConstructor = {
    new (id: string, options: {
        channel?: string;
        video?: string;
        time?: string;
        parent: string[];
        width: string;
        height: string;
        autoplay: boolean;
        muted: boolean;
        playsinline: boolean;
    }): TwitchPlayerHandle;
    READY: string;
};

const twitchPlayerScript = 'https://player.twitch.tv/js/embed/v1.js';
const embedTimeout = 10_000;
let pendingScript: Promise<TwitchPlayerConstructor | null> | undefined;

function availablePlayer() {
    const player = (window as Window & {Twitch?: {Player?: TwitchPlayerConstructor}}).Twitch?.Player;
    return typeof player === 'function' && typeof player.READY === 'string' ? player : null;
}

function loadTwitchPlayer() {
    const player = availablePlayer();
    if (player) return Promise.resolve(player);
    pendingScript ??= new Promise<TwitchPlayerConstructor | null>(resolve => {
        const script = document.createElement('script');
        script.src = twitchPlayerScript;
        script.async = true;

        const finish = (loaded: TwitchPlayerConstructor | null) => {
            clearTimeout(timeout);
            script.onload = null;
            script.onerror = null;
            if (!loaded) script.remove();
            pendingScript = undefined;
            resolve(loaded);
        };
        const timeout = setTimeout(() => finish(null), embedTimeout);
        script.onload = () => finish(availablePlayer());
        script.onerror = () => finish(null);
        document.head.append(script);
    });
    return pendingScript;
}

export type TwitchEmbedFailure = 'unavailable' | 'timeout';

export function RunTwitchPlayer({id, channel, video, offset, onReady, onFailure, onDispose}: {
    id: 'vod' | 'live';
    channel?: string;
    video?: string;
    offset?: number;
    onReady?: (player: TwitchPlayerHandle) => void;
    onFailure: (reason: TwitchEmbedFailure) => void;
    onDispose?: (player: TwitchPlayerHandle) => void;
}) {
    const container = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const element = container.current;
        if (!element) return;

        let active = true;
        let player: TwitchPlayerHandle | undefined;
        let readyEvent: string | undefined;
        const readyTimeout = setTimeout(() => {
            active = false;
            onFailure(player ? 'timeout' : 'unavailable');
        }, embedTimeout);
        const handleReady = () => {
            clearTimeout(readyTimeout);
            if (active && player) onReady?.(player);
        };

        const handleFailure = () => {
            if (!active) return;
            clearTimeout(readyTimeout);
            onFailure('unavailable');
        };

        void loadTwitchPlayer().then(Player => {
            if (!active) return;
            if (!Player) {
                handleFailure();
                return;
            }
            try {
                const time = typeof offset === 'number' && Number.isFinite(offset)
                    ? `${Math.max(0, Math.floor(offset))}s`
                    : undefined;
                player = new Player(id, {channel, video, time, parent: [window.location.hostname],
                    width: '100%', height: '100%', autoplay: true, muted: true, playsinline: true});
                readyEvent = Player.READY;
                player.addEventListener(readyEvent, handleReady);
            } catch {
                handleFailure();
            }
        }, handleFailure);

        return () => {
            active = false;
            clearTimeout(readyTimeout);
            if (player && readyEvent) {
                player.removeEventListener?.(readyEvent, handleReady);
                onDispose?.(player);
            }
            // Twitch owns the contents of this otherwise empty element.
            element.replaceChildren();
        };
    }, [channel, id, offset, onDispose, onFailure, onReady, video]);

    return <div id={id} ref={container} style={{width: '100%', height: '100%'}}/>;
}

export function RunTwitchChat({channel}: {channel: string}) {
    const frame = useRef<HTMLIFrameElement>(null);
    useEffect(() => {
        const url = new URL(`https://www.twitch.tv/embed/${encodeURIComponent(channel)}/chat`);
        url.searchParams.set('darkpopout', '');
        url.searchParams.set('parent', window.location.hostname);
        if (frame.current) frame.current.src = url.href;
    }, [channel]);
    return <iframe ref={frame} title="Twitch Chat" height="100%" width="100%" style={{border: 0}}/>;
}
