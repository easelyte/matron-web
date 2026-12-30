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
import { bindSharedAttachmentScope } from "../file-preview/shared-scope";
import { OwnerLocalFilesContext } from "../../markdown";
import { useTasksLook } from "../../tasks-look";
import { DetailVariantContext } from "../../tracker/detail-variant";
import { ItemDetail } from "../../tracker/ItemDetail";
import { ItemSkin } from "../../tracker/ItemSkin";
import { TrackerLinkInfoContext, type TrackerLinkInfo } from "../../tracker-link-title";
import type { MissionItemRef, SharedMission } from "../../types";
import { personName } from "./shared";
import { focusSharedBack, SharedGone, SharedItemFrame, SharedItemLoading } from "./SharedItemFrame";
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

function mountDetail(element: HTMLDivElement | null): (() => void) | undefined {
    focusSharedBack(element);
    if (element) return bindSharedAttachmentScope(element);
}

export function SharedItemPage({
    client,
    mission,
    itemId,
    items,
    ended = false,
    onOpenItem,
    backLabel = "Mission",
    onBack,
    refreshAccess,
}: {
    client: MatronJournalClient;
    mission: SharedMission;
    itemId: string;
    items: MissionItemRef[];
    /** The mission has left the user's shares. */
    ended?: boolean;
    onOpenItem: (id: string) => void;
    /** Where Back goes. */
    backLabel?: string;
    onBack: (denied?: boolean) => void;
    refreshAccess: () => Promise<void>;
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
    const gone = ended || failure === "gone";
    const load = useCallback(async (): Promise<void> => {
        if (gone) return;
        const read = ++reads.current;
        const generation = client.sessionGeneration;
        const current = (): boolean => read === reads.current && generation === client.sessionGeneration;
        try {
            const out = await client.timelineApi().item(itemId);
            if (!current()) return;
            if (out.item.mission_id !== mission.id) {
                setRecord(undefined);
                setFailure("gone");
            } else {
                setRecord(out);
                setFailure(undefined);
            }
        } catch (error) {
            if (!current()) return;
            if (isTrackerNotFound(error)) {
                setRecord(undefined);
                setFailure("gone");
            } else setFailure("failed");
        }
    }, [client, itemId, mission.id, gone]);
    const refresh = useCallback(() => {
        if (gone) return;
        void refreshAccess();
        void load();
    }, [gone, refreshAccess, load]);
    const visible = useCallback(() => {
        if (document.visibilityState === "visible") refresh();
    }, [refresh]);
    useEffect(() => {
        if (gone) {
            setRecord(undefined);
            setFailure("gone");
            return;
        }
        void load();
        const timer = window.setInterval(visible, REFRESH_MS);
        document.addEventListener("visibilitychange", visible);
        return () => {
            reads.current++;
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", visible);
        };
    }, [gone, load, visible]);
    const updatedAt = record?.item.updated_at;
    const waiting = !gone && sentAt !== undefined && sentAt === updatedAt;
    useEffect(() => {
        if (!waiting) return;
        const timers = QUEUED_READS_MS.map((delay) => window.setTimeout(visible, delay));
        return () => timers.forEach((timer) => window.clearTimeout(timer));
    }, [waiting, visible]);

    const back = (): void => onBack(gone);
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
        onDoubt: (denied) => {
            if (denied) {
                reads.current++;
                setRecord(undefined);
                setFailure("gone");
            } else refresh();
        },
        onNotice: setNotice,
        onOpenItem,
        onBack: back,
    };
    const [stand] = useState(() => sharedItemClient(() => host.current));
    const names = useCallback<TrackerLinkInfo>(
        (user, num) => client.trackerLinkInfo(user ?? ownerKey(mission), num),
        [client, mission],
    );

    let body: React.ReactElement;
    if (gone) body = <SharedGone owner={owner} onBack={back} />;
    else if (shown && !styling) {
        const note = notice ?? (waiting ? `Sent to ${owner}. It shows here once their Matron has it.` : undefined);
        return (
            <div className="mn_SharedItem" ref={mountDetail}>
                <OwnerLocalFilesContext.Provider value>
                    <TrackerLinkInfoContext.Provider value={names}>
                        <DetailVariantContext.Provider value="new">
                            <ItemSkin>
                                <ItemDetail
                                    item={shown.item}
                                    comments={shown.comments}
                                    client={stand}
                                    back={backLabel}
                                    onBack={back}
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
                </OwnerLocalFilesContext.Provider>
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
        <SharedItemFrame onBack={back} back={backLabel}>
            {body}
        </SharedItemFrame>
    );
}
