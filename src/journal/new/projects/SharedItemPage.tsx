/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * An item on a mission another person shares with the user: the item detail, read through the
 * item's `it_…` id. An Editor can comment, close and reopen; a Viewer reads. A file on it is read
 * like any other, and one from another journal is fetched the first time it is opened.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { isTrackerNotFound } from "../../api";
import type { MatronJournalClient } from "../../client";
import { ErrorView } from "../../error-view";
import { viewerFilePath } from "../../files-link";
import { useTasksLook } from "../../tasks-look";
import { DetailVariantContext } from "../../tracker/detail-variant";
import { ItemDetail } from "../../tracker/ItemDetail";
import { ItemSkin } from "../../tracker/ItemSkin";
import { TrackerLinkInfoContext, type TrackerLinkInfo } from "../../tracker-link-title";
import type { MissionItemRef, SharedMission } from "../../types";
import { personName } from "./shared";
import { SharedGone, SharedItemFrame, SharedItemLoading } from "./SharedItemFrame";
import {
    asSharedItem,
    mayWrite,
    ownerKey,
    sharedItemClient,
    type SharedItemHost,
    type SharedItemRecord,
} from "./shared-item";

// The styles its frame and the detail wear; the same sheet the other item pages load.
import "../for-you/item-detail.pcss";

/** How often an open item is read again: a grantee's journal sends no item changes to this app. */
const REFRESH_MS = 60_000;
/** A write another journal has yet to take: when to look for it. */
const QUEUED_READS_MS = [2_000, 6_000, 20_000];

export function SharedItemPage({
    client,
    mission,
    itemId,
    items,
    ended = false,
    onOpenItem,
    back = "Mission",
    onBack,
}: {
    client: MatronJournalClient;
    mission: SharedMission;
    itemId: string;
    items: MissionItemRef[];
    /** The mission has left the user's shares. */
    ended?: boolean;
    onOpenItem: (id: string) => void;
    /** Where Back goes. */
    back?: string;
    onBack: () => void;
}): React.ReactElement {
    const [record, setRecord] = useState<SharedItemRecord>();
    const [failure, setFailure] = useState<"failed" | "gone">();
    const [notice, setNotice] = useState<string>();
    // The item's last change when a queued write left; the note about it goes with the next one.
    const [sentAt, setSentAt] = useState<number>();
    // Its styles are the item detail's, which load once for the whole app.
    const styling = useTasksLook.useSkin().loading;
    const owner = personName(mission);

    const reads = useRef(0);
    const load = useCallback(async (): Promise<void> => {
        const read = ++reads.current;
        try {
            const out = await client.timelineApi().item(itemId);
            if (read !== reads.current) return;
            setRecord(out);
            setFailure(undefined);
        } catch (error) {
            if (read === reads.current) setFailure(isTrackerNotFound(error) ? "gone" : "failed");
        }
    }, [client, itemId]);
    useEffect(() => {
        void load();
        const again = (): void => {
            if (document.visibilityState === "visible") void load();
        };
        const timer = window.setInterval(again, REFRESH_MS);
        document.addEventListener("visibilitychange", again);
        return () => {
            reads.current++;
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", again);
        };
    }, [load]);
    const updatedAt = record?.item.updated_at;
    const waiting = sentAt !== undefined && sentAt === updatedAt;
    useEffect(() => {
        if (!waiting) return;
        const timers = QUEUED_READS_MS.map((delay) => window.setTimeout(() => void load(), delay));
        return () => timers.forEach((timer) => window.clearTimeout(timer));
    }, [waiting, load]);

    const { session } = client.getSnapshot();
    const shown = useMemo(() => record && asSharedItem(record, mission, session), [record, mission, session]);
    const host = useRef<SharedItemHost>(null!);
    host.current = {
        client,
        mission,
        itemId,
        items,
        filedBy: shown?.filedBy ?? null,
        onWritten: async (queued) => {
            setNotice(undefined);
            if (queued) setSentAt(updatedAt);
            else await load();
        },
        onDoubt: () => void load(),
        onNotice: setNotice,
        onOpenItem,
        onBack,
    };
    const [stand] = useState(() => sharedItemClient(() => host.current));
    const names = useCallback<TrackerLinkInfo>(
        (user, num) => client.trackerLinkInfo(user ?? ownerKey(mission), num),
        [client, mission],
    );

    let body: React.ReactElement;
    if (ended || failure === "gone") body = <SharedGone owner={owner} onBack={onBack} />;
    else if (shown && !styling) {
        const note = notice ?? (waiting ? `Sent to ${owner}. It shows here once their Matron has it.` : undefined);
        return (
            // A path in the owner's words is on the owner's computer: it must not open the user's own file.
            <div
                className="mn_SharedItem"
                onClickCapture={(event) => {
                    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
                    if (!viewerFilePath(link?.getAttribute("href") ?? undefined)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    setNotice(`That file is on ${owner}'s computer.`);
                }}
            >
                <TrackerLinkInfoContext.Provider value={names}>
                    <DetailVariantContext.Provider value="new">
                        <ItemSkin>
                            <ItemDetail
                                item={shown.item}
                                comments={shown.comments}
                                client={stand}
                                back={back}
                                onBack={onBack}
                                shared={{ client, write: mayWrite(mission) }}
                                refreshNotice={
                                    failure || note ? (
                                        <div className="mj_TrackerStaleNotice" role="status">
                                            {failure ? "Couldn't refresh this item. " : note}
                                            {failure ? (
                                                <button
                                                    type="button"
                                                    className="mj_TrackerTextButton"
                                                    onClick={() => void load()}
                                                >
                                                    Retry
                                                </button>
                                            ) : null}
                                        </div>
                                    ) : undefined
                                }
                            />
                        </ItemSkin>
                    </DetailVariantContext.Provider>
                </TrackerLinkInfoContext.Provider>
            </div>
        );
    } else if (failure) {
        body = (
            <ErrorView
                retry={() => {
                    setFailure(undefined);
                    void load();
                }}
            />
        );
    } else {
        body = <SharedItemLoading />;
    }
    return (
        <SharedItemFrame onBack={onBack} back={back}>
            {body}
        </SharedItemFrame>
    );
}
