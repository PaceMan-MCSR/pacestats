'use client';

import PendingLink from "@/app/components/PendingLink";
import {useDeferredPrefetch} from "@/app/components/useDeferredPrefetch";

export default function AAHistoryLink({href}: {href: string}) {
    const prefetch = useDeferredPrefetch(href);
    return <PendingLink href={href} prefetch={prefetch}>
        <button className="btn btn-dark">More runs</button>
    </PendingLink>;
}
