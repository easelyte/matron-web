/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * An item opened inside the chat's task sidebar (SH-17), in place of the list: For you's item
 * detail with "‹ Tasks" back to the list and a close, or a back chevron to the chat in the main pane.
 * The sidebar keeps its own copy of the item,
 * read through the client, so opening it or acting on it never moves For you's selection. The copy
 * is read again whenever the sidebar's list reloads, which an item change on the journal causes.
 */

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";

import type { MatronJournalClient } from "../../client";
import { ChevronLeftIcon } from "../../icons";
import { ItemDetail } from "../../tracker/ItemDetail";
import { TaskSidebarEmpty } from "./TaskSidebarEmpty";
import { ItemSkin } from "../../tracker/ItemSkin";
import type { ClientState } from "../../types";

type Record = NonNullable<ClientState["trackerItem"]>;

export interface TaskSidebarDetailProps {
    client: MatronJournalClient;
    num: number;
    /** Changes whenever the sidebar's list reloads: the item is read again then. */
    revision: unknown;
    /** Only the main-pane cover goes directly back to the chat; the sheet goes back to Tasks. */
    cover?: boolean;
    onBack: () => void;
    onClose: () => void;
}

export function TaskSidebarDetail({
    client,
    num,
    revision,
    cover,
    onBack,
    onClose,
}: TaskSidebarDetailProps): React.ReactElement {
    const itemRevision = useSyncExternalStore(client.subscribe, () => client.trackerItemRevision(num));
    const passkeyState = useSyncExternalStore(client.subscribe, client.getSnapshot);
    const [record, setRecord] = useState<Record>();
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let live = true;
        client.readItem(num).then(
            (detail) => {
                if (!live) return;
                if (!detail) {
                    setFailed(true);
                    return;
                }
                setRecord(detail);
                setFailed(false);
            },
            () => {
                if (live) setFailed(true);
            },
        );
        return () => {
            live = false;
        };
    }, [client, num, revision, itemRevision, attempt]);

    // Only this item's record: a read for the one opened before may still be on screen.
    const shown = record?.item.num === num ? record : undefined;

    // Focus goes to "‹ Tasks" when the item opens, and stays there when its record replaces the
    // loading state, unless the user has moved it on since.
    const frame = useRef<HTMLDivElement>(null);
    const loaded = shown !== undefined;
    useEffect(() => {
        const node = frame.current;
        const active = document.activeElement;
        if (!node || (active && active !== document.body && !node.contains(active) && loaded)) return;
        if (loaded && active && node.contains(active) && !active.classList.contains("mj_TrackerBack")) return;
        node.querySelector<HTMLElement>(".mj_TrackerBack")?.focus({ preventScroll: true });
    }, [loaded]);

    if (shown) {
        return (
            <div ref={frame} className="mn_TaskDetail">
                <ItemSkin>
                    {failed ? (
                        <div className="mj_TrackerStaleNotice" role="status">
                            Couldn't refresh this item, so it may be out of date.{" "}
                            <button
                                type="button"
                                className="mj_TrackerTextButton"
                                onClick={() => setAttempt((n) => n + 1)}
                            >
                                Try again
                            </button>
                        </div>
                    ) : null}
                    <ItemDetail
                        item={shown.item}
                        comments={shown.comments}
                        client={client}
                        onBack={onBack}
                        back={cover ? "chat" : "Tasks"}
                        onClose={cover ? undefined : onClose}
                        passkey={passkeyState.passkey}
                        passkeyRefusedItems={passkeyState.passkeyRefusedItems}
                        passkeyBusy={passkeyState.passkeyBusy === true}
                    />
                </ItemSkin>
            </div>
        );
    }
    return (
        <div ref={frame} className="mn_TaskDetail mn_TaskDetail_status">
            <button
                type="button"
                className="mj_TrackerBack mj_TrackerBack_labelled"
                aria-label={cover ? "Back to chat" : "Back to Tasks"}
                onClick={onBack}
            >
                <ChevronLeftIcon />
                <span className="mj_TrackerBack_text">{cover ? "chat" : "Tasks"}</span>
            </button>
            {failed ? (
                <TaskSidebarEmpty
                    state="item-failure"
                    onRetry={() => {
                        setFailed(false);
                        setAttempt((n) => n + 1);
                    }}
                />
            ) : (
                <TaskSidebarEmpty state="item-loading" />
            )}
        </div>
    );
}
