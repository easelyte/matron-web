/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { MatronJournalClient } from "../../src/journal/client";
import { DOC_GOOGLE_ASK } from "../../src/journal/new/docs/doc-asks";
import { start } from "../../src/journal/new/docs/google-cards";
import { SHARE_DOC, type ClientState, type ServerFrame, type Session, type TrackerItem } from "../../src/journal/types";
import { proposal, proposalId, proposalTitle } from "./docs";
import { googleEmail, googleJournal, type GoogleSample } from "./google-share";

/* The proposal shared with Maya, in the states of `docs-share=google-<mode>`. */

const modes: Record<string, Partial<GoogleSample> & { version: number }> = {
    form: { version: 2 },
    /** Two companies to share from. */
    companies: { version: 2 },
    connect: { version: 2, connected: false },
    ask: { version: 2 },
    "v-same": { version: 2, sent: 2 },
    "v-ahead": { version: 4, sent: 2 },
    "v-feedback": { version: 2, sent: 2, feedback: true },
    "v-both": { version: 4, sent: 2, feedback: true },
    "v-suggested": { version: 4, sent: 2, feedback: true, suggested: true },
    "v-agreed": { version: 4, sent: 4, agreed: true },
    "v-sent": { version: 4, sent: 4 },
    draft: { version: 5, sent: 2, feedback: true, prepared: true },
    card: { version: 2, sent: 2, feedback: true },
    off: { version: 2, sent: 2 },
};
/** The draft to start from; the plain proposal until something has been sent. */
export const googleVersion = (mode: string) => (modes[mode]?.sent ? modes[mode].version : undefined);

export function installGoogleShare(
    client: MatronJournalClient,
    account: Session,
    mode: string,
    chat: string,
    now: number,
    setVersion: (version: number) => void,
): Partial<ClientState> {
    const internal = client as unknown as {
        patch: (state: Partial<ClientState>) => void;
        liveListeners: Set<{ frame?: (frame: ServerFrame) => void }>;
    };
    const send = (frame: ServerFrame) => internal.liveListeners.forEach((listener) => listener.frame?.(frame));
    let { version } = modes[mode];
    function changed() {
        if (journal.state.version !== version) setVersion((version = journal.state.version));
        send({ kind: "docs_google", op: "changed", doc_id: proposalId, review_revision: journal.state.revision });
    }
    const journal = googleJournal({
        docId: proposalId,
        title: proposalTitle,
        now,
        ...modes[mode],
        changed,
    });
    if (mode === "companies")
        journal.state.accounts.push({
            ...journal.state.accounts[0],
            id: "acct_2",
            email: "alex@example.com",
            company: "Personal",
        });
    if (version === 4) journal.state.changes = ["Prices: “$1,800” is now “$1,450”.", "New section: Next steps."];
    if (mode === "card")
        journal.state.cards = [{ id: "it_feedback", doc_id: proposalId, title: proposalTitle, alert_revision: 1 }];

    const ask = {
        id: "it_google_ask",
        num: 1,
        kind: "question",
        state: "open",
        resolution: null,
        awaiting: "user",
        rank: 0,
        title: `Share "${proposalTitle}" with ${googleEmail} as a Google Doc?`,
        body: `Your assistant (Claude) asks you to share this document with \`${googleEmail}\` as a Google Doc.`,
        labels: [],
        links: [],
        supersedes: null,
        origin_convo_id: chat,
        origin_convo_title: "Bloom Bakery",
        origin_device_id: 11,
        created_by: "agent",
        created_at: now,
        updated_at: now,
        closed_at: null,
        mission_id: null,
        mission_num: null,
        comment_count: 0,
        last_comment_at: null,
        attachments: [],
        has_image: false,
        consent: DOC_GOOGLE_ASK,
        actions: [SHARE_DOC, "Decline"],
        google_share_ask: { doc_id: proposalId, account_id: "acct_1", email: googleEmail },
    } as TrackerItem;
    let inboxItems = mode === "ask" ? [ask] : [];
    client.listContacts = async () => [
        { id: "ct_maya", address: googleEmail, display_name: "Maya", peer_user: "maya", state: "active" },
    ];
    client.listContactInvites = async () => [];
    client.loadInbox = async () => {
        if (journal.state.file) inboxItems = [];
        internal.patch({ inboxItems, inboxLoadedAt: Date.now() });
    };
    client.answerConsentItem = async (num, label) => {
        if (label === SHARE_DOC) {
            await client.reviewDocShare(num, ask.google_share_ask);
            return false;
        }
        inboxItems = [];
        internal.patch({ inboxItems });
        return true;
    };

    const fetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
        if (url.origin !== account.serverUrl) return fetch(input, init);
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
        const answer = journal.answer(init?.method ?? "GET", url.pathname + url.search, body);
        if (answer) return Response.json(answer.body, { status: answer.status });
        // Nothing is shared with a contact.
        if (url.pathname === `/docs/${proposalId}/sharing`)
            return Response.json({
                id: proposalId,
                title: proposalTitle,
                markdown: proposal,
                version: journal.state.version,
                updated_at: now,
                share: null,
                thread_share_id: null,
                revision: null,
                threads: [],
                archives: [],
            });
        if (url.pathname === "/docs/share-cards") return Response.json({ cards: [], next_cursor: null });
        if (["/notify", "/coordinator"].includes(url.pathname)) return Response.json({});
        return fetch(input, init);
    };
    // Lets the capture script play what happens on the other side.
    Object.assign(window, { googleFixture: { ...journal, changed } });
    if (mode !== "off") queueMicrotask(() => start(client, (update) => internal.patch(update)));
    return {
        docsShareEnabled: mode !== "off",
        googleDocsEnabled: mode !== "off",
        inboxItems,
        ...(mode === "ask" || mode === "card" ? { trackerView: { open: true, view: "inbox" as const } } : {}),
    };
}
