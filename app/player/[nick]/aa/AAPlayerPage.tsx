import PlayerHead from "@/app/components/PlayerHead";
import type {RecentRunRow} from '@/app/components/profile/recentRunPresentation';

import ResetScroll from "@/app/components/ResetScroll";
import RangeChange from "@/app/components/RangeChange";
import {Stat} from "@/app/components/profile/Stat";
import {AARecentRuns} from "@/app/components/profile/AARecentRuns";
import AAHistoryLink from "./AAHistoryLink";
export default function AAPlayerPage({name, uuid, recentRuns, data, days}: {
    name: string,
    uuid: string,
    recentRuns: RecentRunRow[],
    data: any,
    days: number
}) {
    const skinUrl = "https://mc-api.io/render/FULL/" + uuid
    const moreRunsHref = `/player/${name}/runs/aa`;
    return (<main className="main playerStats">
        <div className="container">
            <ResetScroll/>
            <h1 className="header" style={{marginTop: 20, marginBottom: 30}}>
                AA Stats for {name}
                <PlayerHead className="titleHead mx-2" uuid={uuid} alt={name}/>
            </h1>
            <div className="mb-2">
                <RangeChange/>
            </div>
            <div className="row">
                <div className="d-none d-lg-block col-sm-3 col-md-2 col-lg-2 col-xl-2">
                    <img className="playerSkin" src={skinUrl} alt="Player skin"/>
                </div>
                <div className="d-block d-sm-block col-sm-12 col-md-12 col-lg-8 col-xl-7 mb-md-2">
                    <div className="recentContainer mb-2">
                        <AARecentRuns runs={recentRuns}/>
                        <div className="openRuns">
                            <AAHistoryLink href={moreRunsHref}/>
                        </div>
                    </div>
                </div>
            </div>
            <div style={{textAlign: "center"}}>
                <h6>Click on a card to optimize for screenshots</h6>
            </div>
            <div className="row stats-row">
                <div className="col-sm-12 col-md-6 col-xl-4 col-xxl-3">
                    <Stat category="Nether Enters" data={data["nether"]} uuid={uuid} name={name} days={days}/>
                </div>
                <div className="col-sm-12 col-md-6 col-xl-4 col-xxl-3">
                    <Stat category="Bastion Enters" data={data["bastion"]} uuid={uuid} name={name} days={days}/>
                </div>
                <div className="col-sm-12 col-md-6 col-xl-4 col-xxl-3">
                    <Stat category="Fortress Enters" data={data["fortress"]} uuid={uuid} name={name} days={days}/>
                </div>
                <div className="col-sm-12 col-md-6 col-xl-4 col-xxl-3">
                    <Stat category="Stronghold Enters" data={data["stronghold"]} uuid={uuid} name={name} days={days}/>
                </div>
                <div className="col-sm-12 col-md-6 col-xl-4 col-xxl-3">
                    <Stat category="AA End Enters" data={data["end"]} uuid={uuid} name={name} days={days}/>
                </div>
                <div className="col-sm-12 col-md-6 col-xl-4 col-xxl-3">
                    <Stat category="Elytras Obtained" data={data["elytra"]} uuid={uuid} name={name} days={days}/>
                </div>
                <div className="col-sm-12 col-md-6 col-xl-4 col-xxl-3">
                    <Stat category="End Exits" data={data["credits"]} uuid={uuid} name={name} days={days}/>
                </div>
                <div className="col-sm-12 col-md-6 col-xl-4 col-xxl-3">
                    <Stat category="Completions" data={data["finish"]} uuid={uuid} name={name} days={days}/>
                </div>
            </div>
        </div>
    </main>)
}
