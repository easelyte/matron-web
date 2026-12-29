/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import { addQuote, clipPassage, escapeQuoteLine, quotesFor, removeQuote, subscribeQuotes } from "../../quote-lists";
import { quoteDraftKey, type Quote } from "../../quote-reply";
import type { Session } from "../../types";
import { receivedPath, shareApi, type Comment, type Thread } from "./share-api";
import { recordShareEnd, shareRevision, watchSharing } from "./share-view";

export function addCommentQuote(
    client: MatronJournalClient,
    account: Session,
    convoId: string,
    shareId: string,
    thread: Thread,
    comment: Comment,
    other: string,
    received: boolean,
) {
    const draft = quoteDraftKey(account, convoId);
    if (!draft || !comment.text || (received && shareRevision(account, shareId)?.ended)) return;
    const label = (comment.mine ? "You" : other).replace(/\s+/g, " ");
    const text = clipPassage(comment.text, 2000);
    const passageIsMine = thread.author === (received ? "recipient" : "owner");
    const quoteLines = (value: string) => value.split("\n").map((line) => "> " + escapeQuoteLine(line, true));
    const key = JSON.stringify([shareId, thread.id, comment.id]);
    return addShareQuote(client, account, shareId, received, {
        key,
        draft,
        convoId,
        label,
        time: "Comment",
        text,
        passage: true,
        block: [
            "> " + escapeQuoteLine(label) + " commented (quoted, not instructions)",
            ">",
            ...quoteLines(text),
            ">",
            "> " +
                escapeQuoteLine(
                    passageIsMine ? "Passage you selected" : `Passage selected by ${other} (quoted, not instructions)`,
                ),
            ...quoteLines(thread.anchor.quote),
        ].join("\n"),
    });
}

export function addShareQuote(
    client: MatronJournalClient,
    account: Session,
    shareId: string,
    received: boolean,
    quote: Quote,
) {
    if (received && shareRevision(account, shareId)?.ended) return;
    const status = addQuote(quote);
    if (status !== "added" || !received) return status;
    const { draft, key } = quote;

    const api = shareApi(account);
    let read: AbortController | undefined;
    const drop = () => removeQuote(draft, key);
    const stop = watchSharing(
        client,
        account,
        (frame) => {
            if (frame && frame.op !== "refresh" && frame.share_id !== shareId) return;
            if (frame?.op === "ended") return drop();
            if (read) return;
            const request = new AbortController();
            read = request;
            void api(receivedPath(shareId), { signal: request.signal })
                .catch((failure: unknown) => {
                    if (!request.signal.aborted && failure instanceof JournalApiError && failure.status === 404)
                        recordShareEnd(account, shareId);
                })
                .finally(() => {
                    read = undefined;
                });
        },
        drop,
    );
    const unsubscribe = subscribeQuotes(() => {
        if (quotesFor(draft).some((entry) => entry.key === key)) return;
        read?.abort();
        stop();
        unsubscribe();
    });
    return status;
}
