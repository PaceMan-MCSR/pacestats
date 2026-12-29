'use client'

import PlayerHead from "@/app/components/PlayerHead";
import { CategoryType, formatTime } from "@/app/utils";
import { useContext, useState } from "react";
import { UserColoursContext } from "@/app/contexts";
import { colourVars, customClass } from "@/app/components/customColours";

const rankLabel = (rank: number) => rank === -1 ? "" : ` (#${rank})`;

export function Stat({category, uuid, name, days, data}: {
    category: string,
    uuid: string,
    name: string,
    days: number,
    data: {[filter: number] : {ranking: number, value: number}}
}) {
    const [focus, setFocus] = useState(false);

    let count = data[CategoryType.COUNT]
    let avg = data[CategoryType.AVG]
    let fastest = data[CategoryType.FASTEST]
    let conversion = data[CategoryType.CONVERSION]
    const colours = useContext(UserColoursContext)
    if(count === undefined){
        return null;
    }
    return <div className={customClass(colours, "ccStat", "stat mb-4")} onClick={() => {setFocus(!focus)}} style={colourVars(colours)}>
        {!focus && (
            <h4 className="statHeader" style={{marginBottom: 10, userSelect: "none"}}>
                {category}
            </h4>
        )}
        {focus && (
            <div>
                <h4 className="statHeader" style={{marginBottom: 8, userSelect: "none"}}>
                    {category} <div><p>{days === 9999 ? "Lifetime" : days + "d"}</p></div>
                </h4>
                <h5 style={{marginBottom: 12, userSelect: "none"}}>
                    <PlayerHead className="titleHead" style={{width: 24, marginLeft: 0}} uuid={uuid} alt={name}/>
                    {name}
                </h5>
            </div>
        )}
        {/* Single text children let React update the paragraph after a translator wraps its text. */}
        <p>{`Quantity: ${count.value}${rankLabel(count.ranking)}`}</p>
        <p>{`Average: ${formatTime(avg.value, false)}${rankLabel(avg.ranking)}`}</p>
        <p>{`Fastest: ${formatTime(fastest.value)}${rankLabel(fastest.ranking)}`}</p>
        {conversion !== undefined && (
            <p>{`Conversion: ${conversion.value.toFixed(1)}%${rankLabel(conversion.ranking)}`}</p>
        )}
    </div>
}
