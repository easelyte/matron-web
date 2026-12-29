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
import { ChatBubbleIcon } from "../shell/rail-icons";

export default function ShareCardRow({
    client,
    account,
    id,
    time,
    onOpen,
}: {
    client: MatronJournalClient;
    account: Session;
    id: string;
    time: string;
    onOpen: (card: ShareCard) => void;
}) {
    const item = useRef<HTMLLIElement>(null);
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
    const { state, refresh } = useShareView<ShareCard>(
        client,
        account,
        visible ? cardsRoot + "/" + encodeURIComponent(id) : undefined,
        {
            accept: (card) => !shareRevision(account, card.share_id)?.ended,
            invalidate: (card, frame) => frame.op === "ended" && card.share_id === frame.share_id,
            extra: (frame) =>
                frame.kind === "journal" &&
                frame.type === "item" &&
                frame.payload.consent === "doc_share" &&
                frame.payload.item_id === id,
        },
    );
    const card = state.value;
    return (
        <li className="mn_FyRow" ref={item} data-kind="notice">
            {state.ended || !visible ? (
                <span className="mn_FyRow_open">
                    {state.ended ? "Document comment unavailable" : "Document comment"}
                </span>
            ) : (
                <button
                    type="button"
                    className="mn_FyRow_open"
                    aria-label={card?.title}
                    disabled={!card && !state.failed}
                    onClick={() => (card ? onOpen(card) : refresh())}
                >
                    <span className="mn_KindGlyph">
                        <ChatBubbleIcon aria-hidden />
                    </span>
                    <span className="mn_FyRow_head">
                        <span className="mn_FyRow_title">
                            {card?.title ?? (state.failed ? "Retry document comment" : "Document comment")}
                        </span>
                        <span className="mn_FyRow_time">{time}</span>
                    </span>
                    {card && <span className="mn_FyRow_summary">Shared document</span>}
                </button>
            )}
        </li>
    );
}
