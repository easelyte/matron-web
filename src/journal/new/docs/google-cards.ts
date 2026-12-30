/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import type { MatronJournalClient } from "../../client";
import type { ClientState, Session } from "../../types";
import type { ForYouItem } from "../for-you/model";
import type { GoogleAccounts, GoogleOp } from "./google-api";
import { isolated, oneLine, personName } from "./google-names";
import { returnedDoc } from "./google-return";
import { shareApi } from "./doc-request";

/* Google Docs in For you: loaded with the list, and small. What a card opens loads when it opens. */

interface Card {
    id: string;
    doc_id: string;
    title: string;
    alert_revision: number;
}
export type GoogleCardItem = ForYouItem & { docId: string; docTitle: string };
export interface GoogleForYou {
    cards: GoogleCardItem[];
    /** What the rows of the agent's questions say under their title, by item. */
    asks: Record<string, Pick<ForYouItem, "body" | "wholeTitle">>;
}

/** The journal's title once the document itself is gone. */
export const deletedTitle = "Stop sharing a deleted Google Doc";

type Patch = (update: Pick<ClientState, "googleForYou" | "googleReturn" | "feedback">) => void;
const started = new WeakMap<MatronJournalClient, () => void>();
/** When a card was first seen here, for its place in the list: the journal sends no time. */
const first = new Map<string, number>();

/** Keeps the cards up to date for as long as the client runs. Safe to call on every connection. */
export function start(client: MatronJournalClient, patch: Patch) {
    const show = (googleForYou?: GoogleForYou) => patch({ googleForYou });
    let refresh = started.get(client);
    if (!refresh) {
        refresh = keep(client, show);
        started.set(client, refresh);
        let { inboxLoadedAt } = client.getSnapshot();
        client.addLiveListener({ frame: (frame) => frame.kind === "docs_google" && refresh!() });
        client.subscribe(() => {
            const state = client.getSnapshot();
            if (!state.googleDocsEnabled && state.googleForYou) show(undefined);
            if (state.inboxLoadedAt === inboxLoadedAt) return;
            inboxLoadedAt = state.inboxLoadedAt;
            refresh!();
        });
        comeBack(client, patch);
    }
    refresh();
}

/** One load at a time; a call during a load is one more after it, so the last answer wins. */
function keep(client: MatronJournalClient, show: (value: GoogleForYou) => void) {
    let running = false;
    let again = false;
    return async function refresh() {
        const { session, googleDocsEnabled } = client.getSnapshot();
        if (!session || !googleDocsEnabled) return;
        again = running;
        if (running) return;
        running = true;
        // Another account, or the feature gone: the read stops where it is.
        const { signal, stop } = whileCurrent(client, session);
        try {
            await read(client, session, (value) => !signal.aborted && show(value), signal);
        } catch {
            // The list keeps what it had; the next change or visit asks again.
        } finally {
            stop();
            running = false;
        }
        if (again) void refresh();
    };
}

/** Aborts as soon as the account changes or Google sharing goes off. */
function whileCurrent(client: MatronJournalClient, session: Session) {
    const request = new AbortController();
    const stop = client.subscribe(() => {
        const state = client.getSnapshot();
        if (state.session !== session || !state.googleDocsEnabled) request.abort();
    });
    return { signal: request.signal, stop };
}

/** Back from signing in to Google: the chat whose document it started from, or the question. */
function comeBack(client: MatronJournalClient, patch: Patch) {
    if (!window.location.search.startsWith("?google_return")) return;
    window.history.replaceState(null, "", window.location.pathname);
    const back = returnedDoc();
    if (!back) return void tell(client, patch);
    const { doc, op, chat } = back;
    if (chat) {
        // The chat opens the document. Without it, or without the chat, there is only the notice.
        const done = (found: boolean) => {
            if (client.getSnapshot().googleReturn?.done !== done) return;
            patch({ googleReturn: undefined });
            if (!found) void tell(client, patch, op);
        };
        patch({ googleReturn: { doc, chat, done } });
        return void client.selectConversation(chat).then(() => {
            const { conversations } = client.getSnapshot();
            if (conversations.length && !conversations.some(({ id }) => id === chat)) done(false);
        });
    }
    client.openTrackerView({ view: "inbox" });
    const stop = client.subscribe(() => {
        const { inboxItems } = client.getSnapshot();
        const item = inboxItems?.find(({ google_share_ask: ask }) => ask?.doc_id === doc);
        if (!inboxItems) return;
        // First, since opening the question changes the state this listens to.
        stop();
        if (item) void client.reviewDocShare(item.num, item.google_share_ask);
        else void tell(client, patch, op);
    });
}

/** Nothing here to open: how that very sign-in ended. Another account being connected says nothing about it. */
async function tell(client: MatronJournalClient, patch: Patch, id?: string) {
    const { session, googleDocsEnabled } = client.getSnapshot();
    if (!session || !googleDocsEnabled) return;
    const { signal, stop } = whileCurrent(client, session);
    let state: GoogleOp["state"] | undefined;
    // Google's side may still be finishing it when the page is back.
    for (let turn = 0; id && turn < 5 && !signal.aborted; turn++) {
        if (turn) await new Promise((resolve) => setTimeout(resolve, 1000));
        if (signal.aborted) break;
        const path = "/google/ops/" + encodeURIComponent(id);
        const known = await shareApi(session)<{ op: GoogleOp }>(path, { signal }).catch(() => undefined);
        state = known?.op.state;
        if (state !== "queued" && state !== "claimed") break;
    }
    stop();
    if (!signal.aborted) patch({ feedback: { kind: state === "succeeded" ? "googleConnected" : "googleReturned" } });
}

async function read(
    client: MatronJournalClient,
    session: Session,
    show: (value: GoogleForYou) => void,
    signal: AbortSignal,
) {
    const request = shareApi(session);
    const api = async <T>(path: string) => {
        signal.throwIfAborted();
        return request<T>(path, { signal });
    };
    const cards = new Map<string, Card>();
    const cursors = new Set<string>();
    let cursor: string | null = null;
    do {
        if (cursor) cursors.add(cursor);
        const page: { cards: Card[]; next_cursor: string | null } = await api(
            "/docs/google-feedback-cards" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
        );
        for (const card of page.cards) cards.set(card.id, card);
        cursor = page.next_cursor;
    } while (cursor && !cursors.has(cursor));

    const value: GoogleForYou = {
        cards: [...cards.values()].map((card, index) => {
            const key = card.id + ":" + card.alert_revision;
            if (!first.has(key)) first.set(key, Date.now());
            const title = oneLine(card.title);
            return {
                // Not an item with a number: these rows open their own window.
                num: -1 - index,
                kind: "notice",
                title: title === deletedTitle ? title : `New feedback on ${title}`,
                body: "",
                createdAt: first.get(key)!,
                updatedAt: first.get(key)!,
                commentCount: 0,
                open: true,
                needsYou: true,
                spare: false,
                shareCardId: card.id,
                docId: card.doc_id,
                docTitle: title,
            };
        }),
        asks: client.getSnapshot().googleForYou?.asks ?? {},
    };
    show(value);

    // The journal's title names the document and the person; its body says so again. The row says who shares it.
    const asks = (client.getSnapshot().inboxItems ?? []).filter((item) => item.google_share_ask);
    if (!asks.length) return;
    const known = await api<GoogleAccounts>("/google/accounts").catch(() => undefined);
    const words: GoogleForYou["asks"] = {};
    for (const { id, google_share_ask } of asks) {
        const { email, account_id } = google_share_ask!;
        const from = known?.accounts.find((account) => account.id === account_id)?.company;
        const can = `${personName(email)} can comment`;
        words[id] = { body: from ? `From ${isolated(from)} · ${can}` : can, wholeTitle: true };
    }
    show({ ...value, asks: words });
}
