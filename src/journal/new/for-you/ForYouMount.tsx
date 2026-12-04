/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Mounts the new For you screen on the live client: maps tracker items through model.ts and turns
 * taps into the same client calls the current For you makes. Shown in place of the current list
 * when `look.for-you` is `new` (see TrackerPane).
 */

import React, { useCallback, useMemo, useRef, useState } from "react";

import type { MatronJournalClient } from "../../client";
import { copyText } from "../../clipboard";
import type { ClientState, TrackerResolution } from "../../types";
import { fromTrackerItem, type ForYouItem, type ForYouTab } from "./model";
import { ForYouScreen, type RowMenuAction } from "./ForYouScreen";

export function itemLink(serverUrl: string, user: string, num: number): string {
    return `${serverUrl.replace(/\/+$/, "")}/u/${encodeURIComponent(user)}/${num}`;
}

export function ForYouMount({
    client,
    state,
    detail,
}: {
    client: MatronJournalClient;
    state: ClientState;
    detail?: React.ReactNode;
}): React.ReactElement {
    const agents = state.agents;
    const missions = state.missions;
    const names = useMemo(() => {
        const boxes = new Map(agents.map((agent) => [agent.device_id, agent.name.trim()]));
        const missionNames = new Map((missions ?? []).map((mission) => [mission.num, mission.title]));
        return {
            box: (id: number) => boxes.get(id) || undefined,
            mission: (num: number) => missionNames.get(num),
        };
    }, [agents, missions]);

    const inbox = state.inboxItems;
    const done = state.inboxDone?.items;
    const items = useMemo(() => (inbox ?? []).map((item) => fromTrackerItem(item, names)), [inbox, names]);
    const doneItems = useMemo(
        () =>
            done
                ? done.map((item) => {
                      const mapped = fromTrackerItem(item, names);
                      return mapped.open ? { ...mapped, answered: true } : mapped;
                  })
                : undefined,
        [done, names],
    );
    const byNum = useMemo(() => {
        const map = new Map<number, ForYouItem>();
        for (const item of [...items, ...(doneItems ?? [])]) map.set(item.num, item);
        return map;
    }, [items, doneItems]);
    const byNumRef = useRef(byNum);
    byNumRef.current = byNum;

    // Rows whose answer is in flight, so a double tap cannot answer twice. A retry of the same
    // answer reuses its idempotency key.
    const [busy, setBusy] = useState<ReadonlySet<number>>(() => new Set());
    const busyRef = useRef(busy);
    busyRef.current = busy;
    const keys = useRef(new Map<string, string>());
    const withBusy = useCallback(async (num: number, run: () => Promise<unknown>): Promise<void> => {
        if (busyRef.current.has(num)) return;
        setBusy((current) => new Set(current).add(num));
        try {
            await run();
        } finally {
            setBusy((current) => {
                const next = new Set(current);
                next.delete(num);
                return next;
            });
        }
    }, []);

    const answer = useCallback(
        (num: number, label: string): void => {
            const item = byNumRef.current.get(num);
            if (item?.kind === "notice") {
                void withBusy(num, () => client.markItemSeen(num));
                return;
            }
            const slot = `${num}\n${label}`;
            const key = keys.current.get(slot) ?? crypto.randomUUID();
            keys.current.set(slot, key);
            void withBusy(num, async () => {
                if (await client.answerConsentItem(num, label, key)) keys.current.delete(slot);
            });
        },
        [client, withBusy],
    );

    const onOpen = useCallback((num: number) => client.openTrackerItem(num), [client]);

    const onMenu = useCallback(
        (num: number, action: RowMenuAction, label?: string): void => {
            const item = byNumRef.current.get(num);
            switch (action) {
                case "secondary":
                    if (label) answer(num, label);
                    return;
                case "open":
                    client.openTrackerItem(num);
                    return;
                case "copy-link": {
                    const session = client.getSnapshot().session;
                    if (session) void copyText(itemLink(session.serverUrl, session.username, num));
                    return;
                }
                case "mark-done": {
                    if (item?.kind === "notice") {
                        void withBusy(num, () => client.markItemSeen(num));
                        return;
                    }
                    const resolution: TrackerResolution =
                        item?.kind === "question" || item?.kind === "approval"
                            ? "answered"
                            : item?.kind === "decision"
                              ? "decided"
                              : "done";
                    void withBusy(num, () => client.closeTrackerItem(num, resolution));
                    return;
                }
                case "dismiss":
                    void withBusy(num, () => client.closeTrackerItem(num, "cancelled"));
                    return;
            }
        },
        [answer, client, withBusy],
    );

    const onTabChange = useCallback(
        (tab: ForYouTab) => {
            if (tab === "done") void client.loadInboxDone();
        },
        [client],
    );

    const reload = useCallback(() => void client.loadInbox(), [client]);
    const listStatus =
        inbox === undefined
            ? state.inboxError
                ? { title: "Couldn't load the inbox", retry: reload }
                : { title: "Loading…" }
            : undefined;
    // As in the current look: a failed refresh keeps the loaded list, so say it may be out of date.
    const notices = [
        ...(inbox !== undefined && state.inboxError
            ? [{ text: "Couldn't refresh the inbox, so it may be out of date.", retry: reload }]
            : []),
        ...(state.inboxTruncated
            ? [{ text: "Showing a partial inbox — too many open items to load them all. Some rows may be missing." }]
            : []),
    ];

    return (
        <ForYouScreen
            items={items}
            doneItems={doneItems}
            counts={doneItems ? undefined : { done: null }}
            now={Date.now()}
            selectedNum={state.trackerView?.selectedItemId ?? null}
            detail={detail}
            onOpen={onOpen}
            onAnswer={answer}
            onMenu={onMenu}
            onTabChange={onTabChange}
            busy={busy}
            listStatus={listStatus}
            notices={notices}
        />
    );
}
