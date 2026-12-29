/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useRef, useState } from "react";
import type { MatronJournalClient } from "./client";
import { PillButton } from "./new/primitives/primitives";
import { ASK_COORDINATOR, PeopleChatQuote } from "./people-chat-quotes";
import type { JournalEvent, TrackerItem } from "./types";

export function isPeopleCardMarker(event: JournalEvent): boolean {
    return event.type === "item" && event.sender === "journal" && event.payload.consent === "people_chat_card";
}

export function PeopleChatCard({
    event,
    client,
    online,
    closed,
}: {
    event: JournalEvent;
    client: MatronJournalClient;
    online: boolean;
    closed: boolean;
}) {
    const [item, setItem] = useState<TrackerItem>();
    const [loadFailed, setLoadFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [busy, setBusy] = useState(false);
    const [answered, setAnswered] = useState<string>();
    const [error, setError] = useState<string>();
    const key = useRef<{ label: string; id: string } | undefined>(undefined);
    const inFlight = useRef(false);
    const { num, item_id: id, title } = event.payload;
    useEffect(() => {
        if (!online || item || typeof num !== "number") return;
        const abort = new AbortController();
        setLoadFailed(false);
        void client.readItem(num, abort.signal).then(
            (detail) => {
                if (abort.signal.aborted) return;
                if (detail && detail.item.id === id && detail.item.consent === "people_chat_card") setItem(detail.item);
                else setLoadFailed(true);
            },
            () => {
                if (!abort.signal.aborted) setLoadFailed(true);
            },
        );
        return () => abort.abort();
    }, [client, num, id, online, attempt, item]);

    async function answer(label: string): Promise<void> {
        if (!item || inFlight.current || !online || closed || answered) return;
        inFlight.current = true;
        setBusy(true);
        setError(undefined);
        if (key.current?.label !== label) key.current = { label, id: crypto.randomUUID() };
        try {
            if (await client.tapItem({ item, comment: null, label }, key.current.id)) setAnswered(label);
            else setError(client.getSnapshot().trackerError ?? "That didn’t go through. Try again.");
        } catch {
            setError("That didn’t go through. Try again.");
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    }

    const actions = item?.kind === "question" ? [ASK_COORDINATOR, "Dismiss"] : ["Seen"];
    return (
        <li className="mj_PeopleAgentCard">
            <strong dir="auto">{item?.title ?? (typeof title === "string" ? title : "From your chat")}</strong>
            {item ? (
                <PeopleChatQuote body={item.body} />
            ) : (
                <p role={loadFailed ? "alert" : "status"}>
                    {loadFailed ? "Couldn’t load the card." : online ? "Loading card…" : "Connect to load this card."}
                </p>
            )}
            {loadFailed && online && (
                <PillButton variant="outline" onClick={() => setAttempt(attempt + 1)}>
                    Retry
                </PillButton>
            )}
            {item?.state === "open" && !closed && !answered && (
                <div className="mj_PeopleBanner_actions">
                    {actions
                        .filter((label) => item.actions?.includes(label))
                        .map((label, index) => (
                            <PillButton
                                key={label}
                                variant={index ? "outline" : "filled"}
                                disabled={!online || busy}
                                onClick={() => void answer(label)}
                            >
                                {label}
                            </PillButton>
                        ))}
                </div>
            )}
            {answered && (
                <small role="status">
                    {answered === ASK_COORDINATOR
                        ? "Asked your Coordinator."
                        : answered === "Seen"
                          ? "Seen"
                          : "Dismissed"}
                </small>
            )}
            {error && !closed && <p role="alert">{error}</p>}
        </li>
    );
}
