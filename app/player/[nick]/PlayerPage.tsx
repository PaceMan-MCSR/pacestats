'use client'

import type {RecentRunRow} from '@/app/components/profile/recentRunPresentation';

import Link from "next/link";
import ResetScroll from "@/app/components/ResetScroll";
import RangeChange from "@/app/components/RangeChange";
import { RecentRuns } from "@/app/components/profile/RecentRuns";
import { Stat } from "@/app/components/profile/Stat";
import { TwitchEntry } from "@/app/components/profile/TwitchEntry";
import { NPHStat } from "@/app/components/profile/NPHStat";
import BastionFort from "@/app/components/BastionFort";
import {useSearchParams} from "next/navigation";
import { UserColoursContext, UsersContext } from "@/app/contexts";
import { defaultNameColor, getDarkerColor, getDisplayName, getNameColor, getUserColours } from "@/app/utils";
import { colourVars, customClass } from "@/app/components/customColours";
import { useIntentLink } from "@/app/components/useIntentLink";
import { useDeferredPrefetch } from "@/app/components/useDeferredPrefetch";
import PlayerInfoSeed from "@/app/components/PlayerInfoSeed";
import {Suspense, use} from "react";

type PlayerStatsData = [
    Awaited<ReturnType<typeof import('@/app/data').fetchPlayerStatsFromRedis>>,
    Awaited<ReturnType<typeof import('@/app/data').fetchNphFromRedis>>,
];

export default function PlayerPage({name, uuid, recentRuns, twitches, stats, days, users, seedPlayer}: {
    name: string,
    uuid: string,
    recentRuns: RecentRunRow[],
    twitches: any[],
    stats: Promise<PlayerStatsData>,
    days: number,
    users: any,
    seedPlayer: boolean,
}) {
    const skinUrl = "https://mc-api.io/render/FULL/" + uuid
    const headUrl = "https://mc-api.io/render/FACE/" + uuid + "?size=8"
    const searchParams = useSearchParams()
    const bastionFort = searchParams.get("bastionFort") === "true"
    const nameColor = getNameColor(users, uuid)
    const colours : any = getUserColours(users, uuid)
    const playerUser = users?.find((user: any) => user.uuid === uuid)
    const moreRunsLink = useIntentLink(`/player/${name}/runs`);
    const prepareMoreRuns = useDeferredPrefetch(moreRunsLink.linkProps.href);
    const pendingMoreRuns = moreRunsLink.pending;

    return (
        <UsersContext.Provider value={users}>
            <UserColoursContext.Provider value={colours}>
                <main className="main playerStats" style={{
                    backgroundColor: `#${colours?.bg}`,
                    height: "100%",
                    minHeight: "calc(100vh - 56px)",
                }}>
                    <div className="container">
                        <ResetScroll/>
                        {seedPlayer && <PlayerInfoSeed nick={name === "jojoe77777" ? "COVlD19" : name} info={{
                            id: uuid,
                            displayName: playerUser?.displayName || null,
                            color: playerUser?.color || null,
                            bgColor: playerUser?.bgColor || null,
                        }}/>}
                        <h1 className="header" style={{marginTop: 0, paddingTop: 30, marginBottom: 30}}>
                            <span style={{
                                color: nameColor,
                                filter: `drop-shadow(0px 0px 2px #000000)`
                            }}>Stats for {getDisplayName(users, uuid, name)}</span>
                            <img className="titleHead mx-2" style={nameColor !== defaultNameColor ? {
                                marginTop: "-5px",
                                border: "2px solid " + nameColor,
                                boxSizing: "content-box",
                                filter: `drop-shadow(0px 0px 2px #000000)`
                            } : {marginTop: "-5px"}} src={headUrl} alt={name}/>
                        </h1>
                        <div className="mb-2" style={{textAlign: "center"}}>
                            <BastionFort bastionFort={bastionFort} navigate={false}/>
                        </div>
                        <div className="mb-2">
                            <RangeChange/>
                        </div>
                        <div className="row">
                            <div className="d-none d-lg-block col-sm-3 col-md-2 col-lg-2 col-xl-2">
                                <img className="playerSkin" src={skinUrl} style={nameColor !== defaultNameColor ? {
                                    filter: `drop-shadow(0px 0px 3px ${nameColor}) drop-shadow(0px 0px 5px #000000)`
                                } : {}} alt="Player skin"/>
                            </div>
                            <div className="d-block d-sm-block col-sm-12 col-md-12 col-lg-8 col-xl-7 mb-md-2">
                                <div className="recentContainer mb-2">
                                    <RecentRuns runs={recentRuns}/>
                                    <div className="openRuns">
                                        {/* Give an immediately clicked run priority over speculative history work. */}
                                        <Link {...moreRunsLink.linkProps} prefetch={prepareMoreRuns || moreRunsLink.linkProps.prefetch}>
                                            <div className={customClass(colours, "ccMoreRuns")} style={{opacity: pendingMoreRuns ? 0.7 : 1, ...colourVars(colours)}}>
                                                <button className="btn btn-dark">More runs</button>
                                            </div>
                                        </Link>
                                    </div>
                                </div>
                            </div>
                            <div className="col-12 col-sm-6 col-md-6 col-lg-2 col-xl-3">
                                {twitches !== null && twitches.length > 0 ?
                                    <h4 className="twitchHeader" style={colours.isCustom ? {
                                        color: `#${colours.name}`,
                                        filter: `drop-shadow(0px 0px 2px #000000)`
                                    } : {}}>Twitch Accounts</h4> : null}
                                {twitches !== null ? twitches.map((twitch, idx) => <TwitchEntry key={idx}
                                                                                                twitch={twitch}/>) : null}
                            </div>
                            <div className="d-none d-sm-block d-md-block d-lg-none col-sm-6 col-md-6 mt-md-5">
                                <img
                                    className={twitches !== null && twitches.length > 1 ? "playerSkin-tall" : "playerSkin"}
                                    src={skinUrl} alt="Player skin"/>
                            </div>
                        </div>
                        <div style={{textAlign: "center"}}>
                            <h6 style={colours.isCustom ? {
                                color: `#${colours.name}`,
                                filter: `drop-shadow(0px 0px 2px #000000)`
                            } : {}}>Click on a card to optimize for screenshots</h6>
                        </div>
                        <Suspense fallback={<div className="text-center" role="status">Loading statistics…</div>}>
                            <PlayerStats stats={stats} name={name} days={days} headUrl={headUrl} bastionFort={bastionFort}/>
                        </Suspense>
                    </div>
                </main>
            </UserColoursContext.Provider>
        </UsersContext.Provider>)
}

function PlayerStats({stats, name, days, headUrl, bastionFort}: {
    stats: Promise<PlayerStatsData>,
    name: string,
    days: number,
    headUrl: string,
    bastionFort: boolean,
}) {
    const [data, nph] = use(stats);
    const structures = bastionFort
        ? [['bastion', 'Bastion'], ['fortress', 'Fortress']]
        : [['first_structure', 'First Structure'], ['second_structure', 'Second Structure']];
    const splits = [
        ['nether', 'Nether Enters'],
        ...structures,
        ['first_portal', 'First Portal'],
        ['stronghold', 'Stronghold'],
        ['end', 'End Enter'],
        ['finish', 'Finish'],
    ];
    return <div className="row stats-row">
        {nph.count > 0 && <div className="col-sm-12 col-md-6 col-xl-4 col-xxl-3">
            <NPHStat nick={name} data={nph} headUrl={headUrl} days={days}/>
        </div>}
        {nph.count === 0 && <div className="col-sm-12 col-md-6 col-xl-4 col-xxl-3">
            <NPHStat data={null} nick={name}/>
        </div>}
        {splits.map(([split, category]) => <div className="col-sm-12 col-md-6 col-xl-4 col-xxl-3" key={split}>
            <Stat category={category} data={data[split]} headUrl={headUrl} name={name} days={days}/>
        </div>)}
    </div>;
}
