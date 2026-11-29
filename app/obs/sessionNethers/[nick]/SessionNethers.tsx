'use client'

import {useOverlayData} from '@/app/obs/useOverlayData';
import {overlayNameQuery} from '@/app/obs/sessionSubscription';
import {MAX_OVERLAY_NPH_DECIMALS, overlayInteger} from '@/app/obs/numericSettings';
import type {CSSProperties} from 'react';

const refresh = 60

export interface SessionNethersSettings {
    hours: number,
    hoursBetween: number,
    demo: boolean,
    color: string,
    font: string,
    nph: boolean,
    nphDp: number,
    liveOnly: boolean,
    decimals: number,
    nphRight: boolean
}

export default function SessionNethers({name, settings, initialData, initialDataAt}: {
    name: string,
    settings: SessionNethersSettings,
    initialData?: any,
    initialDataAt?: number
}) {

    const key = `/stats/api/getSessionNethers/?name=${overlayNameQuery(name)}&hours=${settings.hours}&hoursBetween=${settings.hoursBetween}&nph=${settings.nph}&liveOnly=${settings.liveOnly}&dp=${settings.decimals}`
    const { data } = useOverlayData(key,
        {demo: settings.demo, refreshInterval: refresh * 1000, initialData, initialDataAt}
    )

    if(data && data.error) {
        return <main className="main obs sessionNethers">
            <div className="container">
                <h1>{data.error}</h1>
            </div>
        </main>
    }

    const nphDp = overlayInteger(settings.nphDp, 0, 0, MAX_OVERLAY_NPH_DECIMALS);
    const dp = overlayInteger(settings.decimals, 0, 0, 3);
    const emptyAverage = dp > 0 ? `0:00.${"0".repeat(dp)}` : "0:00";
    const style: CSSProperties = {fontSize: "600%", color: settings.color, fontFamily: settings.font, fontVariantNumeric: "tabular-nums"};

    return (<main className={"main obs sessionNethers" + (settings.demo ? " demoBrowser" : "")}>
        <h1 style={style}>
            {data?.count ?? 0}<br/>
        </h1>
        <h1 style={style}>
            {data?.avg ?? emptyAverage}<br/>
        </h1>
        <h1 style={{...style, textAlign: settings.nphRight ? "right" : "left"}}>
            {settings.nph ? (data?.rnph ?? 0).toFixed(nphDp) : ""}
        </h1>
    </main>)
}
