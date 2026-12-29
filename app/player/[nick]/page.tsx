import {profileIcon} from "@/app/playerProfiles";
import {recentRunRows} from '@/app/components/profile/recentRunPresentation';
import {
    getCached,
    getAllNamesByNick,
    getAllNamesByTwitch,
    getPlayerRuns,
    getUserInfo, fetchPlayerStatsFromRedis, fetchTwitchesFromRedis, fetchNphFromRedis,
} from "@/app/data";
import Link from "next/link";
import {fixDisplayName} from "@/app/utils";
import PlayerPage from "@/app/player/[nick]/PlayerPage";
import {cache} from "react";
import {optionalPlayerInfo} from "@/app/player/optionalPlayerInfo";

const loadNames = cache(async (nick: string) =>
    await getCached(getAllNamesByNick, "getAllNamesByNick", nick) ??
    await getCached(getAllNamesByTwitch, "getAllNamesByTwitch", nick));

export async function generateMetadata(props: { params: Promise<{ nick: string }> }) {
    const params = await props.params;
    let nick = params.nick
    if (nick === "jojoe77777" || nick === "jojoe" || nick === "COVID19") nick = "COVlD19"
    const names = await loadNames(nick);
    if(names === null){
        return {
            title: 'Unknown player',
            description: 'jojoe7SadPag',
            icons: {
                icon: [
                    '/stats/jojoe7sadpag.ico'
                ]
            }
        }
    }
    const realNick = names.nick
    const uuid = names.uuid
    return {
        title: 'Stats for ' + realNick,
        description: '',
        icons: {
            icon: [
                await profileIcon(uuid)
            ]
        }
    }
}

export default async function Page(
    props: {
        params: Promise<{ nick: string }>,
        searchParams: Promise<{ [key: string]: string | undefined }>
    }
) {
    const searchParams = await props.searchParams;
    const params = await props.params;
    let days: number = parseInt(searchParams["days"] || "30")
    if (isNaN(days)) {
        days = 30
    }
    // don't let users specify custom ranges at this stage, to avoid lb cache misses
    if (days !== 1 && days !== 7 && days !== 30 && days !== 9999) {
        days = 30
    }
    let nick = params.nick
    if (nick === "jojoe77777" || nick === "jojoe" || nick === "COVID19") nick = "COVlD19"
    const names = await loadNames(nick);
    if (names === null) return (<main className="main playerStats">
        <div className="container">
            <h1 className="header">Player not found</h1>
            <div className="row">
                <Link href="/player" className="goBack">
                    <button className="btn btn-dark">Back</button>
                </Link>
            </div>
        </div>
    </main>)

    let realNick = fixDisplayName(names.nick)
    const uuid = names.uuid

    const stats = Promise.all([
        fetchPlayerStatsFromRedis(uuid, days),
        fetchNphFromRedis(uuid, days),
    ]);
    // React reads this under the profile's statistics boundary. Attach a
    // handler while the independently loaded first screen is still pending.
    void stats.catch(() => {});
    const [recentRuns, playerUser, twitches] = await Promise.all([
        getCached(getPlayerRuns, "getPlayerRuns", uuid, 4),
        optionalPlayerInfo(getCached(getUserInfo, "getUserInfo", uuid)),
        fetchTwitchesFromRedis(uuid),
    ]);
    // The profile only renders this player's customization. Search resolves
    // its own results, so other players do not need to cross the client boundary.
    return <PlayerPage name={realNick} uuid={uuid} recentRuns={recentRunRows(recentRuns)} twitches={twitches}
                       stats={stats} days={days} users={playerUser ? [playerUser] : []}
                       seedPlayer={playerUser !== undefined}/>
}
