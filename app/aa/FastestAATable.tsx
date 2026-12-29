import {blankAvatar} from "@/app/playerProfiles";
import {CategoryType, fixDisplayName, formatTime} from "@/app/utils";
import {Entry, FastestEntry} from "@/app/types";
import BoardLink from "@/app/components/tables/BoardLink";

export function FastestAATable({catName, catId, days, data} : {catName: string, catId: string, days: number, data: any}) {
    const lbSize = 10
    if(!data){
        return <div className="tableWrapper col-sm-12 col-md-6 col-xl-4 col-xxl-3">
            <p className="tableHeader">{catName}</p>
            <table className="table table-dark caption-top">
                <thead>
                <tr>
                    <th>#</th>
                    <th id="name">Name</th>
                    <th>Time</th>
                </tr>
                </thead>
                <tbody>
                {
                    Array.from(Array(10).keys()).map((entryIdx) => {
                        return <tr key={entryIdx}>
                            <td className="col-1"><p>{entryIdx + 1}</p></td>
                            <td className="col-10">
                                <p>
                                    <img className="avatar dummyAvatar" src={blankAvatar} alt="Loading"/>
                                </p>
                                <div className="loadingSkeleton"></div>
                            </td>
                            <td className="col-1"><p>...</p></td>
                        </tr>
                    })
                }
                </tbody>
            </table>
        </div>
    }
    if(data[CategoryType.FASTEST][catId].length === 0) {
        return null
    }

    return <div className="tableWrapper col-sm-12 col-md-6 col-xl-4 col-xxl-3">
        <p className="tableHeader">{catName}</p>
        <table className="table table-dark caption-top">
            <thead>
            <tr>
                <th>#</th>
                <th id="name">Name</th>
                <th>Time</th>
            </tr>
            </thead>
            <tbody>
            {
                Object.entries(data[CategoryType.FASTEST][catId]).slice(0, lbSize).map((entry, entryIdx) => {
                    let d = entry[1] as FastestEntry
                    let name = fixDisplayName(d.name)
                    let value: string = formatTime(d.value)
                    let linkUrl = "/player/" + name + "/aa/"
                    let runId = d.runId
                    return <tr key={entryIdx}>
                        <td className="col-1"><p>{entryIdx + 1}</p></td>
                        <td className="col-10">
                            <BoardLink name={name} uuid={d.uuid} linkUrl={linkUrl} lowPriority={entryIdx >= 3}/>
                        </td>
                        <td className="col-1">
                            <p>
                                {value.toString()}
                            </p>
                        </td>
                    </tr>
                })
            }
            </tbody>
        </table>
    </div>
}
