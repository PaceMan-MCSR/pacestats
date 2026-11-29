'use client'

import {useRunStore, useRunStoreApi} from "./RunStore";
import type {WorldSnapshot} from "./RunStore";
import ResetScroll from "@/app/components/ResetScroll";
import "../../styles/run.css"
import RunData from "@/app/run/[worldid]/RunData";
import {useCallback, useState} from "react";
import RunCard from "@/app/run/[worldid]/RunCard";
import RunButtons from "@/app/run/[worldid]/RunButtons";
import RunHeader from "@/app/run/[worldid]/RunHeader";
import {useShallow} from 'zustand/react/shallow';
import {RunTwitchChat, RunTwitchPlayer} from './RunTwitchPlayer';
import type {TwitchEmbedFailure, TwitchPlayerHandle} from './RunTwitchPlayer';

function RunVod({video, offset, hasBeenLive}: {video: string; offset?: number; hasBeenLive: boolean}) {
    const store = useRunStoreApi();
    const [failure, setFailure] = useState<TwitchEmbedFailure | null>(null);
    const handleReady = useCallback((player: TwitchPlayerHandle) => {
        store.setState({vodEmbed: player});
    }, [store]);
    const handleDispose = useCallback((player: TwitchPlayerHandle) => {
        if (store.getState().vodEmbed === player) store.setState({vodEmbed: undefined});
    }, [store]);

    if (failure) return hasBeenLive ? null : <div className="vod fake">
        <div className="fakeVod">
            {failure === 'timeout' ? <p>VOD is private or deleted</p> :
                <p><a href={`https://www.twitch.tv/videos/${encodeURIComponent(video)}`}>Watch VOD on Twitch</a></p>}
        </div>
    </div>;

    return <div className="vod">
        <div className="noBlack"/>
        <RunTwitchPlayer id="vod" video={video} offset={offset}
                         onReady={handleReady} onFailure={setFailure} onDispose={handleDispose}/>
    </div>;
}

function RunLive({channel, onReady}: {channel: string; onReady: () => void}) {
    const [failure, setFailure] = useState<TwitchEmbedFailure | null>(null);

    return <div className="live">
        {failure ? <div className="fakeVod">
            <p><a href={`https://www.twitch.tv/${encodeURIComponent(channel)}`}>Watch stream on Twitch</a></p>
        </div> : <RunTwitchPlayer id="live" channel={channel} onReady={onReady} onFailure={setFailure}/>}
        <div className="chatWrapper">
            <div className="chat">
                <RunTwitchChat channel={channel}/>
            </div>
        </div>
    </div>;
}

export default function RunPage({params, initialWorld}: {
    params: { worldid: string },
    initialWorld: WorldSnapshot,
}) {
    const isLive = useRunStore(state => state.isLive);
    const isLoading = useRunStore(state => state.isLoading);
    // Polling changes bookkeeping fields even when the visible run is unchanged.
    // Keep the layout and embedded player independent of those updates.
    const data = useRunStore(useShallow(state => state.data == null ? state.data : {
        vodId: state.data.vodId,
        vodOffset: state.data.vodOffset,
        twitch: state.data.twitch,
    }));
    const [hasBeenLive, setHasBeenLive] = useState(false)
    const handleLive = useCallback(() => setHasBeenLive(true), []);

    if(isLoading || data === undefined){
        return (<main className="main world">
                <div className="container">
                    <ResetScroll/>
                    <RunData params={params} initialWorld={initialWorld}/>
                    <div className="row justify-content-center">
                        <div className="col-lg-8 col-xl-7">
                            <h1 className="header mb-4">
                                Loading...
                            </h1>
                        </div>
                    </div>
                </div>
            </main>
        )
    }

    if(data === null){
        return (<main className="main world">
                <div className="container">
                    <ResetScroll/>
                    <RunData params={params} initialWorld={initialWorld}/>
                    <div className="row justify-content-center">
                        <div className="col-12">
                            <h1 className="header mb-4">
                                Unknown run
                            </h1>
                        </div>
                    </div>
                    <div className="row justify-content-center">
                        <div className="col-12 unknownRun">
                            <p>ID must be a world ID hash or the numerical ID of a run</p>
                        </div>
                    </div>
                </div>
            </main>
        )
    }

    return (
        <main className="main world">
            <div className="container">
                <ResetScroll />
                <RunData params={params} initialWorld={initialWorld}/>
                <div className="row">
                    <div className="col-12 twitchWrapper">
                        {!isLive && data.vodId && (
                            <RunVod key={data.vodId} video={String(data.vodId)} offset={data.vodOffset} hasBeenLive={hasBeenLive}/>
                        )}
                        {isLive && data.twitch && (
                            <RunLive key={data.twitch} channel={data.twitch} onReady={handleLive}/>
                        )}
                    </div>
                </div>
                {isLive && data.twitch && (
                    <div className="chatBuffer"></div>
                )}
                <div className="row justify-content-center">
                    <div className="col-12">
                        <RunHeader />
                    </div>
                </div>
                <div className="row justify-content-center">
                    <div className="col-12">
                        <RunCard />
                    </div>
                </div>
                <div className="row justify-content-center align-content-center">
                    <div className="col-12">
                        <RunButtons/>
                    </div>
                </div>
                <div className="row justify-content-center align-content-center mt-3">
                    <div className="col-12 col-sm-10 col-lg-8 col-xl-7 col-xxl-6">
                        <h2 className="header">Useful Information</h2>
                        <ul className="faq-list">
                            <li>Click on the player&apos;s name to view their profile</li>
                            <li>Splits from live runs are updated every 3 seconds automatically</li>
                            <li>For runs with VODs, click on splits in the run card to jump timestamps</li>
                            <li>Rewind to the start of a run by refreshing (or click the left side of card)</li>
                        </ul>
                    </div>
                </div>
            </div>
        </main>
    )
}
