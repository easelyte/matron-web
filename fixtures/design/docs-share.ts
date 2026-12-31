/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { MatronJournalClient } from "../../src/journal/client";
import type { ClientState, ServerFrame, Session, TrackerItem } from "../../src/journal/types";
import type { Anchor } from "../../src/journal/new/docs/share-anchor";
import type { Received, ShareCard, ShareRole, Thread } from "../../src/journal/new/docs/share-api";
import { packing, proposalEditMarkdown, type homeDocs } from "./docs";

const shareId = "share-packing";
const cardId = "it_doc_comment";
const receivedPath = "/docs/shared-with-me/" + shareId;
const cardPath = "/docs/share-cards/" + cardId;
const passage = "Put the beach bag in the boot.";

export function installDocsShare(
    client: MatronJournalClient,
    account: Session,
    mode: string,
    now: number,
    editing?: ReturnType<typeof homeDocs>,
) {
    if (editing) mode = mode.slice("edit-".length);
    const id = editing?.cardDocId ?? "packing";
    const root = "/docs/" + id;
    const ownerPath = root + "/sharing";
    const ownerName = editing ? "Sam" : "Alex";
    const recipient = mode.startsWith("received");
    let shared = mode === "shared" || mode === "owner-card" || recipient;
    let ended = false;
    let role: ShareRole = editing && shared ? "edit" : "comment";
    let lastBy: NonNullable<Received["last_by"]> = "owner_agent";
    let peerError: string | undefined;
    let restoreAttempt: object | undefined;
    let failRestore = false;
    let editError: string | undefined;
    let editable = true;
    const privateLink = "\n\n[Working notes](file:///example/notes)";
    const fullText = () => text() + privateLink;
    const base = () => "shown-" + summary().version;
    function advance(markdown: string, who: NonNullable<Received["last_by"]>) {
        if (!editing) return;
        const next = summary().version + 1;
        editing.setProposalVersion(next, markdown);
        versions.unshift({
            version: next,
            title: summary().title,
            updated_at: now,
            by_name: who === "owner" ? "You" : "Priya",
        });
        lastBy = who;
        live("changed");
    }
    const authors = ["Priya", "You", "Claude", "Priya's agent"];
    const versions = authors
        .map((by_name, index) => ({
            version: 4 + index,
            by_name,
            updated_at: now - [60 * 24 * 10, 18, 6, 1][index] * 60000,
            title: editing?.proposalVersion().title,
        }))
        .reverse();
    const text = () => editing?.proposalVersion().markdown ?? packing;
    let ask = mode === "ask";
    if (ask) client.answerConsentItem = MatronJournalClient.prototype.answerConsentItem.bind(client);
    let seen = false;
    let revision = 1;
    let fail = false;
    let failedKey: string | undefined;
    let readStatus = 0;
    let hold: (() => void) | undefined;
    let holdNext = false;
    const packingThreads: Thread[] = [
        {
            id: "thread-bag",
            state: "open",
            author: "recipient",
            anchor: { quote: passage, occurrence: 1, occurrences: 1 },
            comments: [
                {
                    id: "comment-priya",
                    author: "recipient",
                    mine: recipient,
                    text: "Can we load it last? We’ll stop for a swim before check-in.",
                    created_at: now - 60_000,
                },
                {
                    id: "comment-alex",
                    author: "owner",
                    mine: !recipient,
                    text: "Good idea. I’ll leave it by the door.",
                    created_at: now,
                },
            ],
        },
        {
            id: "thread-window",
            state: "resolved",
            author: "owner",
            anchor: { quote: "Leave the window open", occurrence: 1, occurrences: 1 },
            comments: [
                {
                    id: "comment-window",
                    author: "owner",
                    mine: !recipient,
                    text: "Updated the checklist.",
                    created_at: now,
                },
            ],
        },
    ];
    // `joins=0`: a server that makes every save a version.
    const joins = new URLSearchParams(location.search).get("joins") !== "0";
    const threads = editing ? [] : packingThreads;
    const internal = client as unknown as {
        patch: (state: Partial<ClientState>) => void;
        handleFrame: (frame: ServerFrame) => Promise<void>;
    };
    const contact = (name: string) => ({
        id: "ct_" + name.toLowerCase(),
        address: name.toLowerCase(),
        display_name: name,
        peer_user: name.toLowerCase(),
        state: "active" as const,
    });
    client.listContacts = async () => [contact(recipient ? ownerName : "Priya"), ...(editing ? [] : [contact("Sam")])];
    client.listContactInvites = async () => [];
    client.selectConversation = async (id) => {
        internal.patch({ selectedConversationId: id, trackerView: undefined, events: [] });
    };
    const alert: ShareCard = {
        id: cardId,
        share_id: shareId,
        doc_id: recipient ? undefined : id,
        thread_id: "thread-bag",
        title: `${recipient ? ownerName : "Priya"} commented on ${editing?.proposalVersion().title ?? "Packing plan"}`,
        alert_revision: 1,
        unread: true,
    };
    const item = {
        id: cardId,
        num: 1,
        title: "Document comment",
        body: "",
        kind: "notice",
        state: "open",
        awaiting: "user",
        created_at: now,
        updated_at: now,
        consent: "doc_share",
        comment_count: 0,
        labels: [],
    } as unknown as TrackerItem;
    const askItem: TrackerItem = {
        ...item,
        id: "it_doc_ask",
        kind: "question",
        title: 'Share "Packing plan" with Priya?',
        body: "Your assistant asks you to share Packing plan with Priya. Nothing is shared until you press Share yourself.",
        consent: "doc_share_ask",
        actions: ["Share…", "Decline"],
        share_ask: { doc_id: "packing", contact_id: "ct_priya", contact: "priya" },
    };
    const inbox = () => (ask ? [askItem] : mode !== "ask" && shared && !seen ? [item] : []);
    client.loadInbox = async () => internal.patch({ inboxItems: inbox() });
    client.sendMessage = async (text, id, _mentions, _to, receipt) => {
        receipt?.("fixture-message", client.getSnapshot().connection === "online");
        window.dispatchEvent(new CustomEvent("fixture-doc-share-sent", { detail: text }));
        window.dispatchEvent(new CustomEvent("fixture-doc-message", { detail: { text, id } }));
        return true;
    };
    const live = (op: "changed" | "ended") => {
        void internal.handleFrame({
            kind: "docs_share",
            op,
            share_id: shareId,
            revision: ++revision,
            doc_id: recipient ? undefined : id,
        });
    };
    window.addEventListener("fixture-doc-share", (event) => {
        const action = (event as CustomEvent<string>).detail;
        if (action === "end" || action === "missing") {
            shared = false;
            ended = true;
            if (action === "end") live("ended");
        } else if (action === "peer_unsupported" || action === "peer_unreachable") peerError = action;
        else if (action === "peer-ok") peerError = undefined;
        else if (action === "fail-restore") failRestore = true;
        else if (action.startsWith("edit-error-")) editError = action.slice("edit-error-".length);
        else if (action === "comment-only") {
            role = "comment";
            live("changed");
        } else if (action === "uneditable") {
            editable = false;
            live("changed");
        } else if (action === "unknown-agent") {
            internal.patch({
                conversations: client.getSnapshot().conversations.map((chat) => ({ ...chat, agent_kind: null })),
            });
        } else if (action === "agent-saved") advance(proposalEditMarkdown(7), "your_agent");
        else if (action === "owner-saved") advance(proposalEditMarkdown(7), "owner_agent");
        else if (action === "sign-out") void client.logout();
        else if (action.startsWith("by-")) {
            lastBy = action.slice(3) as typeof lastBy;
            live("changed");
        } else if (action === "fail-comment") fail = true;
        else if (action === "offline") internal.patch({ connection: "offline" });
        else if (action === "online") internal.patch({ connection: "online" });
        else if (action === "rate-limited") {
            readStatus = 429;
            live("changed");
        } else if (action === "fail-read") readStatus = 503;
        else if (action === "restore-read") readStatus = 0;
        else if (action === "hold") holdNext = true;
        else if (action === "release") hold?.();
        else if (action === "flag-off") internal.patch({ docsShareEnabled: false });
        else if (action === "reconnect") void internal.handleFrame({ kind: "docs_share", op: "refresh" });
    });
    // Somebody changes a few words of the document, as the document editor's check asks.
    window.addEventListener("fixture-doc-change", (event) => {
        const { who, from, to } = (event as CustomEvent<Record<"who" | "from" | "to", string>>).detail;
        advance(text().replace(from, to), who as NonNullable<Received["last_by"]>);
    });
    const fetch = window.fetch.bind(window);
    const headers = { "Cache-Control": "private, no-store" };
    const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
    const empty = () => new Response(null, { status: 204, headers });
    const missing = () => json({ error: "not_found" }, 404);
    function summary(): Omit<Received, "markdown" | "threads"> {
        const current = editing?.proposalVersion();
        return {
            share_id: shareId,
            title: current?.title ?? "Packing plan",
            version: current?.version ?? 2,
            updated_at: versions.find((item) => item.version === current?.version)?.updated_at ?? now - 60_000,
            owner_label: ownerName,
            revision,
            ...(editing && { role, last_by: lastBy }),
        };
    }
    function owner(url: URL) {
        const { title, version, updated_at } = summary();
        return {
            title,
            version,
            updated_at,
            markdown: text(),
            share: shared
                ? {
                      share_id: shareId,
                      contact_id: "ct_priya",
                      recipient_label: "Priya",
                      revision,
                      ...(editing && { role }),
                  }
                : null,
            thread_share_id: shared || ended ? shareId : null,
            revision,
            threads: shared || ended || url.searchParams.has("archive") ? threads : [],
            archives: ended ? [{ share_id: shareId, ended_at: now, revision }] : [],
            next_cursor: null,
        };
    }
    window.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
        if (url.origin !== account.serverUrl) return fetch(input, init);
        if (["/notify", "/coordinator"].includes(url.pathname)) return json({});
        const path = url.pathname;
        const method = init?.method ?? "GET";
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
        if (path.startsWith(root) || (editing && path.startsWith(receivedPath)))
            window.dispatchEvent(new CustomEvent("fixture-doc-request", { detail: { path, method, body } }));
        const peerFailure = () => json({ error: peerError }, peerError === "peer_unreachable" ? 503 : 409);
        if (path === root + "/share" && method === "POST") {
            if (body.role === "edit" && peerError) return peerFailure();
            role = body.role ?? "comment";
            shared = true;
            ask = false;
            live("changed");
            return json({ share_id: shareId, revision }, 201);
        }
        if (path === root + "/share/" + shareId && method === "PATCH") {
            if (!shared) return missing();
            if (body.role === "edit" && peerError) return peerFailure();
            role = body.role;
            live("changed");
            return json({ role, revision });
        }
        if (path === root + "/share/" + shareId && method === "DELETE") {
            shared = false;
            ended = true;
            live("ended");
            return empty();
        }
        if (path === "/docs/share-cards")
            return json({ cards: shared ? [{ ...alert, unread: !seen }] : [], next_cursor: null });
        if (path === cardPath) {
            if (!shared) return missing();
            if (method === "PATCH") {
                seen = true;
                return empty();
            }
            return json({ ...alert, unread: !seen });
        }
        if (path === "/docs/shared-with-me") return json({ shares: shared ? [summary()] : [], next_cursor: null });
        if (path === ownerPath) return json(owner(url));
        if (editing && path === root && method === "GET")
            return json({ ...editing.proposalVersion(), markdown: fullText() });
        if (editing && method === "PUT" && (path === root || path === receivedPath)) {
            const owner = path === root;
            if (!owner && !shared) return missing();
            if (!owner && role !== "edit") return json({ error: "edit_not_allowed" }, 403);
            if (editError) {
                const error = editError;
                editError = undefined;
                if (error === "stale_version") advance(proposalEditMarkdown(7), "owner_agent");
                return json(
                    { error },
                    (
                        {
                            not_found: 404,
                            peer_unreachable: 503,
                            private_address: 400,
                            hidden_characters: 400,
                            markdown_too_large: 413,
                            share_paused: 423,
                            edit_not_allowed: 403,
                        } as Record<string, number>
                    )[error] ?? 409,
                );
            }
            if ((owner ? body.base_version !== summary().version : body.base !== base()) || !body.mutation_key)
                return json({ error: "stale_version" }, 409);
            if (owner && !body.markdown.includes(privateLink)) return json({ error: "private_address" }, 400);
            advance(owner ? body.markdown.replace(privateLink, "") : body.markdown, owner ? "owner" : "you");
            return owner ? json({ doc: editing.proposalVersion() }) : json({ version: summary().version, revision });
        }
        if (editing && path === root + "/versions") {
            return json({ versions: versions.filter((item) => item.version <= summary().version) });
        }
        if (editing && path.startsWith(root + "/versions/")) {
            const [number, action] = path.slice((root + "/versions/").length).split("/");
            const version = versions.find((item) => item.version === Number(number));
            if (!version) return missing();
            if (!action)
                return json({
                    ...version,
                    markdown: version.version === summary().version ? text() : proposalEditMarkdown(version.version),
                    private: version.version === 4,
                });
            if (failRestore) {
                failRestore = false;
                restoreAttempt = body;
                return json({}, 503);
            }
            if (restoreAttempt && JSON.stringify(body) !== JSON.stringify(restoreAttempt)) {
                return json({ error: "mutation_key_reused" }, 409);
            }
            if (body.base_version !== summary().version || !body.mutation_key) {
                return json({ error: "stale_version" }, 409);
            }
            const next = summary().version + 1;
            editing.setProposalVersion(next, proposalEditMarkdown(version.version));
            versions.unshift({ ...version, version: next, updated_at: now, by_name: "You" });
            if (version.version === 4 && shared) {
                shared = false;
                ended = true;
                live("ended");
            } else live("changed");
            return json({ doc: editing.proposalVersion() });
        }
        if (path === receivedPath) {
            if (!shared) return missing();
            if (readStatus) return json({}, readStatus);
            const response = json({
                ...summary(),
                markdown: text(),
                threads,
                ...(editing && { editable: role === "edit" && editable, ...(role === "edit" && { base: base() }) }),
                ...(editing && joins && { joins_saves: true }),
            });
            if (holdNext) {
                holdNext = false;
                await new Promise<void>((resolve) => {
                    hold = resolve;
                });
            }
            return response;
        }
        const match = /\/threads(?:\/([^/]+))?(?:\/comments(?:\/([^/]+))?)?$/.exec(path);
        if (match && (path.startsWith(ownerPath) || path.startsWith(receivedPath))) {
            if (!shared) return missing();
            if (method === "POST" && fail) {
                fail = false;
                failedKey = body.mutation_key;
                return json({}, 503);
            }
            if (failedKey && method === "POST") {
                if (body.mutation_key !== failedKey) return json({ error: "mutation_key_reused" }, 409);
                failedKey = undefined;
            }
            const author = recipient ? "recipient" : "owner";
            const comment = { id: crypto.randomUUID(), text: body.text, author, mine: true, created_at: now } as const;
            let thread = threads.find(({ id }) => id === match[1]);
            if (method === "POST" && !match[1]) {
                thread = {
                    id: crypto.randomUUID(),
                    anchor: body.anchor as Anchor,
                    state: "open",
                    author,
                    comments: [],
                };
                threads.push(thread);
            }
            if (!thread) return missing();
            if (method === "POST") thread.comments.push(comment);
            if (method === "PATCH") thread.state = body.state;
            if (method === "DELETE") {
                const deleted = thread.comments.find(({ id }) => id === match[2]);
                if (deleted) deleted.text = null;
                if (thread.comments.every(({ text }) => text === null)) threads.splice(threads.indexOf(thread), 1);
            }
            live("changed");
            return json({ thread_id: thread.id, comment_id: comment.id, revision }, method === "POST" ? 201 : 200);
        }
        return fetch(input, init);
    };
    return {
        docsShareEnabled: mode !== "off",
        docsEditEnabled: !!editing,
        features: { ...client.getSnapshot().features, docs_join_saves: joins },
        inboxItems: inbox(),
        ...(mode === "received-card" || mode === "owner-card" || mode === "ask"
            ? { trackerView: { open: true, view: "inbox" as const } }
            : {}),
    };
}
