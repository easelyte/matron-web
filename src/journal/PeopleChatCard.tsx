/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useRef, useState } from "react";
import type { MatronJournalClient } from "./client";
import { promptCardHeader, promptStatus } from "./agent-spawn-card";
import { PromptPeopleGlyph } from "./icons";
import { ASK_COORDINATOR, isPeopleQuote, PeopleChatQuote } from "./people-chat-quotes";
import { isWorkCard } from "./people-chat-work";
import type { JournalEvent, TrackerItem } from "./types";

export function isPeopleCardMarker(event: JournalEvent): boolean {
    return event.type === "item" && event.sender === "journal" && event.payload.consent === "people_chat_card";
}

export function PeopleChatCard({
    event,
    client,
    online,
    closed,
    revision = event.seq,
    more,
    coordinator = true,
}: {
    event: JournalEvent;
    client: MatronJournalClient;
    online: boolean;
    closed: boolean;
    /** The last change of its item: the card is read again when that moves on. */
    revision?: number;
    /** Below the answers, while there is something to answer. */
    more?: React.ReactNode;
    /** Whether a question can go on to the reader's Coordinator. */
    coordinator?: boolean;
}) {
    const [item, setItem] = useState<TrackerItem>();
    const [loadFailed, setLoadFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [busy, setBusy] = useState(false);
    const [answered, setAnswered] = useState<string>();
    const [error, setError] = useState<string>();
    const key = useRef<{ label: string; id: string } | undefined>(undefined);
    const inFlight = useRef(false);
    const read = useRef(0);
    const { num, item_id: id, title, consent } = event.payload;
    useEffect(() => {
        if (!online || read.current === revision || typeof num !== "number") return;
        const abort = new AbortController();
        setLoadFailed(false);
        void client.readItem(num, abort.signal).then(
            (detail) => {
                if (abort.signal.aborted) return;
                if (detail && detail.item.id === id && detail.item.consent === consent) {
                    read.current = revision;
                    setItem(detail.item);
                } else setLoadFailed(true);
            },
            () => {
                if (!abort.signal.aborted) setLoadFailed(true);
            },
        );
        return () => abort.abort();
    }, [client, num, id, consent, online, attempt, revision]);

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

    const work = isWorkCard(event);
    const actions = work ? ["Yes", "Not now"] : item?.kind === "question" ? [ASK_COORDINATOR, "Dismiss"] : ["Seen"];
    return (
        <div className="mj_PromptCard mj_AskCard mj_PeopleAgentCard">
            {promptCardHeader(event.ts, item?.title ?? (typeof title === "string" ? title : "From your chat"))}
            <div className="mj_PromptBody">
                <span className="mj_PromptGlyph" aria-hidden="true">
                    <PromptPeopleGlyph />
                </span>
                <div className="mj_PromptQuestion">
                    {item ? (
                        isPeopleQuote(item) ? (
                            <PeopleChatQuote body={item.body} />
                        ) : (
                            <span dir="auto">{item.body}</span>
                        )
                    ) : (
                        <span role={loadFailed ? "alert" : "status"}>
                            {loadFailed
                                ? "Couldn’t load the card."
                                : online
                                  ? "Loading card…"
                                  : "Connect to load this card."}
                        </span>
                    )}
                </div>
            </div>
            {loadFailed && online && (
                <div className="mj_PromptOptions">
                    <button type="button" onClick={() => setAttempt(attempt + 1)}>
                        Retry
                    </button>
                </div>
            )}
            {item?.state === "open" && !closed && !answered && (
                <>
                    <div className="mj_PromptOptions">
                        {actions
                            .filter(
                                (label) => item.actions?.includes(label) && (coordinator || label !== ASK_COORDINATOR),
                            )
                            .map((label, index) => (
                                <button
                                    key={label}
                                    type="button"
                                    className={index ? undefined : "mj_PromptOption_affirmative"}
                                    disabled={!online || busy}
                                    onClick={() => void answer(label)}
                                >
                                    {label}
                                </button>
                            ))}
                    </div>
                    {more}
                </>
            )}
            {answered && (
                <div role="status">
                    {promptStatus(
                        "answered",
                        work
                            ? answered
                            : answered === ASK_COORDINATOR
                              ? "Asked your Coordinator."
                              : answered === "Seen"
                                ? "Seen"
                                : "Dismissed",
                        "mj_Answered",
                    )}
                </div>
            )}
            {error && !closed && promptStatus("failed", error)}
        </div>
    );
}
