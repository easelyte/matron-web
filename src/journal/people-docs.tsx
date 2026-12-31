/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The documents of a people chat: one list for the cards under the messages, the header and the
 * lines that say one changed. Titles are only in memory: a document that is no longer shared keeps
 * its own until the app is closed.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { JournalApiError } from "./api";
import type { MatronJournalClient } from "./client";
import { formatClockTime } from "./date-format";
import { ChatDocsContext, type ChatDocs } from "./new/docs/context";
import type { DocSummary } from "./new/docs/source";
import { Row } from "./people-chat-row";
import { cleanPeopleChatText, noticeKind, peerOf, peopleChatError } from "./people-chat-model";
import { capitalised, ownAgentName } from "./people-chat-to";
import { useTap } from "./people-own-answer";
import { PillButton } from "./new/primitives/primitives";
import { DeviceSheet } from "./DevicesSettings";
import { formatMessageTime } from "./room-sender";
import type { JournalEvent, MessageTo, PeopleChat } from "./types";

const EVERY = 300;

export type Send = (method: "GET" | "POST", path: string, body?: object, signal?: AbortSignal) => Promise<unknown>;

export interface PeopleDoc {
    id: string;
    /** The share it is read through; null for one of the reader's own that isn't shared. */
    shareId: string | null;
    /** Only for the reader's own. */
    docId?: string;
    state: string;
    lastBy?: string;
    /** Whoever it is shared with can comment on it, not change it. */
    commentOnly?: boolean;
    /** Absent when the document can't be read. */
    summary?: Pick<DocSummary, "id" | "title" | "version" | "updated_at">;
}

export interface PeopleDocs {
    byId: ReadonlyMap<string, PeopleDoc>;
    status?: "loading" | "failed";
    /** The list is older than the newest message with a document. */
    behind?: boolean;
    retry: () => void;
    ui?: typeof import("./new/docs/entrances");
}

/** A title or name from the other person as one line, without characters that hide in it. */
export const oneLine = (text: unknown): string =>
    typeof text === "string" ? cleanPeopleChatText(text).replace(/\s+/g, " ") : "";

function read(body: unknown): Map<string, PeopleDoc> {
    const rows = (body as { docs?: unknown } | null)?.docs;
    if (!Array.isArray(rows)) throw new Error("Documents without a list.");
    return new Map(
        (rows as Record<string, unknown>[])
            .filter((row) => typeof row?.id === "string")
            .map((row) => {
                const id = row.id as string;
                const { title, version, updated_at: at } = row;
                const readable = typeof version === "number" && Number.isFinite(new Date(at as number).getTime());
                return [
                    id,
                    {
                        id,
                        shareId: typeof row.share_id === "string" ? row.share_id : null,
                        docId: row.yours === true && typeof row.doc_id === "string" ? row.doc_id : undefined,
                        state: String(row.state),
                        lastBy: typeof row.last_by === "string" ? row.last_by : undefined,
                        commentOnly: row.state === "open" && row.role === "comment",
                        ...(readable && {
                            summary: { id, title: oneLine(title) || "Document", version, updated_at: at as number },
                        }),
                    },
                ];
            }),
    );
}

/** A document that ended is listed without its title: it keeps the one this app knew it by. */
function keepTitles(docs: Map<string, PeopleDoc>, known: PeopleDocs["byId"] | undefined): Map<string, PeopleDoc> {
    for (const doc of docs.values()) if (doc.state === "ended") doc.summary ??= known?.get(doc.id)?.summary;
    return docs;
}

/** The documents a message carries. */
export const messageDocs = (event: JournalEvent): string[] =>
    Array.isArray(event.payload.docs)
        ? event.payload.docs.flatMap((doc: { id?: unknown } | null) => (typeof doc?.id === "string" ? [doc.id] : []))
        : [];

/** The document a line of the journal's says was changed. */
export function changedDoc(event: JournalEvent): { id: string; version?: number } | undefined {
    const doc = event.payload.doc as { id?: unknown; version?: unknown } | null | undefined;
    if (noticeKind(event) !== "chat.doc") return;
    return { id: String(doc?.id), version: typeof doc?.version === "number" ? doc.version : undefined };
}

/** What the other person and their agent did, in the line it is folded into. */
export function foldWords(events: readonly JournalEvent[], docs: PeopleDocs["byId"], peer: string): string {
    const changed = new Set(events.flatMap((event) => changedDoc(event)?.id ?? []));
    if (changed.size > 1) return `${peer} changed ${changed.size} documents`;
    if (changed.size) {
        const title = docs.get([...changed][0])?.summary?.title;
        return `${peer} changed ${title ? `“${title}”` : "a document"}`;
    }
    return `${peer} and their agent · ${events.length} message${events.length === 1 ? "" : "s"}`;
}

/** One change, in the opened line. */
export function DocChange({ event, docs }: { event: JournalEvent; docs: PeopleDocs["byId"] }): React.ReactElement {
    const { id, version } = changedDoc(event)!;
    return (
        <Row kind="mj_EventTile_systemNotice" seq={event.seq}>
            <div className="mj_QuietLine">
                <span dir="auto">
                    {[docs.get(id)?.summary?.title ?? "Document", version && `v${version}`, formatClockTime(event.ts)]
                        .filter(Boolean)
                        .join(" · ")}
                </span>
            </div>
        </Row>
    );
}

export function usePeopleDocs(
    client: MatronJournalClient,
    send: Send,
    on: boolean,
    events: readonly JournalEvent[],
): PeopleDocs {
    // Another chat or account brings another `send`: nothing of the last one is drawn for it.
    const [held, setHeld] = useState<{ of: Send; docs?: Map<string, PeopleDoc>; failed?: boolean; upTo?: number }>();
    const [ui, setUi] = useState<PeopleDocs["ui"]>();
    const again = useRef<() => void>(undefined);
    const newest = useMemo(
        () =>
            events.reduce(
                (seq, event) => (event.payload.docs || noticeKind(event) === "chat.doc" ? event.seq : seq),
                0,
            ),
        [events],
    );
    const latest = useRef(newest);
    latest.current = newest;
    useEffect(() => {
        // From the chunk that has them for every other chat.
        if (on)
            void import("./new/docs/controller").then(
                (docs) => setUi(docs.ui),
                () => {},
            );
    }, [on]);
    useEffect(() => {
        if (!on) return;
        const abort = new AbortController();
        let timer: number | undefined;
        let last = 0;
        let running = false;
        let asked = false;
        const load = async (): Promise<void> => {
            timer = undefined;
            if (running) {
                asked = true;
                return;
            }
            running = true;
            last = Date.now();
            const upTo = latest.current;
            try {
                const docs = read(await send("GET", "/docs", undefined, abort.signal));
                if (!abort.signal.aborted)
                    setHeld((now) => ({ of: send, docs: now?.of === send ? keepTitles(docs, now.docs) : docs, upTo }));
            } catch (error) {
                if (abort.signal.aborted) return;
                // Refused is not the same as unanswered: only then may the last list stay.
                const refused = error instanceof JournalApiError && error.status < 500;
                setHeld((now) => ({
                    of: send,
                    docs: !refused && now?.of === send ? now.docs : undefined,
                    failed: true,
                    upTo,
                }));
            } finally {
                running = false;
                if (asked && !abort.signal.aborted) {
                    asked = false;
                    ask();
                }
            }
        };
        const ask = (): void => {
            timer ??= window.setTimeout(() => void load(), Math.max(0, last + EVERY - Date.now()));
        };
        again.current = ask;
        ask();
        let online = client.getSnapshot().connection === "online";
        const stopState = client.subscribe(() => {
            const now = client.getSnapshot().connection === "online";
            if (now && !online) ask();
            online = now;
        });
        const stopLive = client.addLiveListener({
            frame(frame) {
                if (frame.kind !== "docs" && frame.kind !== "docs_share") return;
                if (frame.op === "ended")
                    setHeld(
                        (now) =>
                            now && {
                                ...now,
                                docs:
                                    now.docs &&
                                    new Map(
                                        [...now.docs].map(([id, doc]) => [
                                            id,
                                            doc.shareId === frame.share_id && !doc.docId
                                                ? { id, shareId: doc.shareId, state: "ended", summary: doc.summary }
                                                : doc,
                                        ]),
                                    ),
                            },
                    );
                ask();
            },
        });
        window.addEventListener("focus", ask);
        return () => {
            abort.abort();
            window.clearTimeout(timer);
            again.current = undefined;
            stopState();
            stopLive();
            window.removeEventListener("focus", ask);
        };
    }, [client, send, on]);
    useEffect(() => {
        if (newest) again.current?.();
    }, [newest]);
    const now = on && held?.of === send ? held : undefined;
    return useMemo(
        () => ({
            byId: now?.docs ?? new Map(),
            status: now?.failed ? "failed" : now?.docs ? undefined : "loading",
            behind: newest > (now?.upTo ?? 0),
            retry: () => again.current?.(),
            ui,
        }),
        [now, ui, newest],
    );
}

/** Who changed a document last, as the reader calls them. */
function lastBy(doc: PeopleDoc, agent: string, peer: string): string {
    if (doc.state === "mine_only") return "Only you";
    return { me: "You", my_agent: agent, peer, peer_agent: `${peer}'s agent` }[doc.lastBy ?? ""] ?? "Edited earlier";
}

const opens = (doc: PeopleDoc | undefined): doc is PeopleDoc & Required<Pick<PeopleDoc, "summary">> =>
    !!doc?.summary && (doc.state === "open" || doc.state === "mine_only");

export interface DocWords {
    /** What the reader's own agent is called. */
    agent: string;
    peer: string;
    /** Whether the chat has ended, and with it what was shared in it. */
    ended: boolean;
    open: (doc: PeopleDoc) => void;
}

/** A document under the message it was posted with; it stays there and shows the newest version. */
export function PeopleDocCard({
    id,
    docs,
    words,
}: {
    id: string;
    docs: PeopleDocs;
    words: DocWords;
}): React.ReactElement | null {
    const { ui, byId, status, behind } = docs;
    if (!ui) return null;
    const doc = byId.get(id);
    const ready = opens(doc);
    return (
        <ui.DocRow
            card
            doc={doc?.summary ?? { title: "Document", version: 0, updated_at: 0 }}
            agent={ready ? lastBy(doc, words.agent, words.peer) : undefined}
            more={ready && doc.commentOnly ? `${doc.docId ? words.peer : "You"}\u00a0can\u00a0comment` : undefined}
            note={
                ready
                    ? undefined
                    : doc?.state === "ended"
                      ? words.ended
                          ? "The chat ended, so this is no longer shared."
                          : "No longer shared"
                      : doc?.state === "paused"
                        ? "Sharing is paused"
                        : !doc && (behind || status === "loading")
                          ? "Loading…"
                          : "Can't be reached right now"
            }
            onOpen={ready ? () => words.open(doc) : undefined}
        />
    );
}

/** The entry every chat with documents has in its header. */
export function PeopleDocsHeader({ docs, words }: { docs: PeopleDocs; words: DocWords }): React.ReactElement | null {
    const { ui, byId, status, retry } = docs;
    const value = useMemo(() => {
        const documents = [...byId.values()]
            .filter(opens)
            .map((doc) => ({ ...doc.summary, by: lastBy(doc, words.agent, words.peer) }));
        return {
            documents,
            source: { status, retry },
            open: (id: string) => words.open(byId.get(id)!),
        } as unknown as ChatDocs;
    }, [byId, status, retry, words]);
    if (!ui || !value.documents.length) return null;
    return (
        <ChatDocsContext.Provider value={value}>
            <ui.DocsHeader />
        </ChatDocsContext.Provider>
    );
}

const SharedDocument = React.lazy(() => import("./new/docs/SharedDocument"));

/** The window a document opens in, and what opens it. */
export function useDocWindow(
    client: MatronJournalClient,
    account: React.ComponentProps<typeof SharedDocument>["account"] | undefined,
    peer: string,
    /** The reader's own agent, where it can be asked to change the document. */
    ask: React.ComponentProps<typeof SharedDocument>["ask"],
): [open: (doc: PeopleDoc) => void, window: React.ReactNode] {
    const [opened, setOpened] = useState<PeopleDoc>();
    const open = useCallback((doc: PeopleDoc) => setOpened(doc), []);
    return [
        open,
        opened && account && (
            <React.Suspense fallback={null}>
                <SharedDocument
                    key={opened.id}
                    client={client}
                    account={account}
                    target={{
                        shareId: opened.shareId,
                        docId: opened.docId,
                        ownerName: opened.docId ? undefined : peer,
                    }}
                    ask={ask}
                    close={() => setOpened(undefined)}
                />
            </React.Suspense>
        ),
    ];
}

interface Choice {
    doc_id: string;
    title: string;
    version: number;
    updated_at: number;
    /** Whom it is shared with already. */
    shared_with?: string;
}

function Unread({ retry }: { retry: () => void }): React.ReactElement {
    return (
        <div className="mj_PeopleBanner_actions" role="alert">
            Couldn’t load the list.
            <PillButton variant="outline" onClick={retry}>
                Retry
            </PillButton>
        </div>
    );
}

/** Picks one of the reader's documents; the tap shares and posts it. */
export function DocumentSheet({
    send,
    to,
    chat,
    posted,
    close,
}: {
    send: Send;
    to: MessageTo;
    chat: PeopleChat;
    posted: () => void;
    close: () => void;
}): React.ReactElement {
    const peer = peerOf(chat).name;
    const [choices, setChoices] = useState<Choice[]>();
    const [failed, setFailed] = useState<unknown>();
    const [attempt, setAttempt] = useState(0);
    // The same post again when an answer got lost, not a second one.
    const localIds = useRef(new Map<string, string>());
    const say = (error: unknown): string =>
        docError(error, peer) ??
        (error instanceof JournalApiError && error.code === "no_agent"
            ? `${capitalised(ownAgentName(chat))} can't take it right now. You can send it to ${peer}.`
            : peopleChatError(error, peer).message);
    const [busy, error, tap] = useTap(say);
    useEffect(() => {
        const abort = new AbortController();
        setFailed(undefined);
        send("GET", "/docs/choices", undefined, abort.signal).then(
            (body) => !abort.signal.aborted && setChoices((body as { docs: Choice[] }).docs),
            (reason) => !abort.signal.aborted && setFailed(reason),
        );
        return () => abort.abort();
    }, [send, attempt]);
    const refused = docError(failed, peer);
    return (
        <DeviceSheet id="mj-people-document" title="Document" look="new" showClose onClose={close}>
            {refused ? (
                <p role="alert">{refused}</p>
            ) : failed ? (
                <Unread retry={() => setAttempt(attempt + 1)} />
            ) : !choices ? (
                <p role="status">Loading…</p>
            ) : choices.length ? (
                <>
                    <p>{peer} can open and change it.</p>
                    {choices.map((doc) => {
                        const other = doc.shared_with && doc.shared_with !== peer ? oneLine(doc.shared_with) : "";
                        return (
                            <button
                                type="button"
                                className="mj_PeoplePickerRow"
                                key={doc.doc_id}
                                disabled={busy || !!other}
                                aria-disabled={!!other || undefined}
                                onClick={() =>
                                    tap(async () => {
                                        const { current: ids } = localIds;
                                        if (!ids.has(doc.doc_id)) ids.set(doc.doc_id, crypto.randomUUID());
                                        const local_id = ids.get(doc.doc_id);
                                        await send("POST", "/docs", { doc_id: doc.doc_id, to, local_id });
                                        posted();
                                        close();
                                    })
                                }
                            >
                                <span className="mj_PeopleIdentity">
                                    <strong dir="auto">{oneLine(doc.title) || "Document"}</strong>
                                    <small dir="auto">
                                        {other
                                            ? `Shared with ${other}`
                                            : `v${doc.version} · ${formatMessageTime(doc.updated_at)}`}
                                    </small>
                                </span>
                            </button>
                        );
                    })}
                </>
            ) : (
                <p>You have no documents yet.</p>
            )}
            {error && <p role="alert">{error}</p>}
        </DeviceSheet>
    );
}

/** Why a document could not go to the other person. */
export function docError(error: unknown, peer: string): string | undefined {
    if (!(error instanceof JournalApiError)) return;
    switch (error.code) {
        case "shared_elsewhere":
            return `This is shared with ${oneLine(error.body?.with) || "someone else"}. A document can be shared with one person at a time.`;
        case "peer_unsupported":
            return `${peer}'s Matron can't open documents yet.`;
        case "peer_unreachable":
            return `${peer}'s Matron can't be reached right now. Try again.`;
        case "docs_off":
            return "Documents are turned off on this Matron.";
    }
}
