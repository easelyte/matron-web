/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useRef, useState } from "react";
import type { MatronJournalClient } from "../../client";
import type { Session } from "../../types";
import { cardsRoot, type ShareCard } from "./share-api";
import { shareRevision, useShareView } from "./share-view";
import { useShareWrites } from "./share-write";
import { PillButton } from "../primitives/primitives";
import { ChatBubbleIcon, DocsIcon } from "../shell/rail-icons";

export default function ShareCardRow({
    client,
    account,
    id,
    conversationId,
    cached,
    time,
    onOpen,
}: {
    client: MatronJournalClient;
    account: Session;
    id: string;
    conversationId?: string;
    cached?: ShareCard;
    time: string;
    onOpen: (card: ShareCard) => void;
}) {
    const item = useRef<HTMLLIElement>(null);
    const alert = useRef(0);
    const [visible, setVisible] = useState(false);
    useEffect(() => {
        if (!item.current || typeof IntersectionObserver === "undefined") {
            setVisible(true);
            return;
        }
        const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
        observer.observe(item.current);
        return () => observer.disconnect();
    }, []);
    const path = cardsRoot + "/" + encodeURIComponent(id);
    const { state, refresh, api } = useShareView<ShareCard>(client, account, visible ? path : undefined, {
        accept: (card) => !shareRevision(account, card.share_id)?.ended,
        invalidate: (card, frame) => frame.op === "ended" && card.share_id === frame.share_id,
        extra: (frame) =>
            frame.kind === "journal" &&
            frame.type === "item" &&
            frame.payload.consent === "doc_share" &&
            frame.payload.item_id === id,
    });
    const card = state.value ?? (cached && !shareRevision(account, cached.share_id)?.ended ? cached : undefined);
    if (card) alert.current = Math.max(alert.current, card.alert_revision);
    const arrived = card?.kind === "shared";
    const seen = useShareWrites()();
    const markSeen = () =>
        void seen.run(async (signal) => {
            let revision = alert.current;
            // A 423 or an offline peer cannot resolve the card. The local marker carries the revision.
            for (const event of conversationId ? await client.conversationEvents(conversationId) : []) {
                // The marker of a document that was just shared has none: its card alerts once.
                const alert = event.payload.alert_revision ?? (event.payload.share_card === "shared" ? 1 : undefined);
                if (
                    event.type === "item" &&
                    event.payload.item_id === id &&
                    event.payload.consent === "doc_share" &&
                    typeof alert === "number"
                )
                    revision = Math.max(revision, alert);
            }
            if (signal.aborted) return;
            if (!revision) throw new Error("Missing alert revision");
            await api(path, { method: "PATCH", body: { alert_revision: revision }, signal });
            if (!signal.aborted) void client.loadInbox();
        });
    const canMark = state.paused || state.failed || state.stale;
    return (
        <li className="mn_FyRow" ref={item} data-kind="notice">
            {state.ended || !visible ? (
                <span className="mn_FyRow_open">{state.ended ? "Shared document unavailable" : "Shared document"}</span>
            ) : (
                !state.paused && (
                    <button
                        type="button"
                        className="mn_FyRow_open"
                        aria-label={card?.title}
                        disabled={!card && !state.failed}
                        onClick={() => (card ? onOpen(card) : refresh())}
                    >
                        <span className="mn_KindGlyph">
                            {arrived ? <DocsIcon aria-hidden /> : <ChatBubbleIcon aria-hidden />}
                        </span>
                        <span className="mn_FyRow_head">
                            <span className="mn_FyRow_title">
                                {card?.title ?? (state.failed ? "Retry shared document" : "Shared document")}
                            </span>
                            <span className="mn_FyRow_time">{time}</span>
                        </span>
                        {card && (
                            <span className="mn_FyRow_summary">
                                {!arrived || !card.role
                                    ? "Shared document"
                                    : card.role === "edit"
                                      ? "Can edit"
                                      : "Can comment"}
                            </span>
                        )}
                    </button>
                )
            )}
            {arrived && !state.ended && !state.paused && visible && (
                <PillButton className="mn_FyRow_button" aria-label={`Open: ${card.title}`} onClick={() => onOpen(card)}>
                    <span>Open</span>
                </PillButton>
            )}
            {canMark && (
                <div className="mn_FyRow_open">
                    {state.paused && (
                        <span className="mn_FyRow_summary" role="status">
                            Sharing is paused.
                        </span>
                    )}
                    <div className="mn_FyRow_metadata">
                        {state.paused && (
                            <button type="button" className="mn_FyNotice_retry" onClick={refresh}>
                                Retry
                            </button>
                        )}{" "}
                        <button type="button" className="mn_FyNotice_retry" disabled={!!seen.busy} onClick={markSeen}>
                            Mark as seen
                        </button>
                        {seen.error && (
                            <span className="mn_FyRow_summary" role="status">
                                {seen.error}
                            </span>
                        )}
                    </div>
                </div>
            )}
        </li>
    );
}
