/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useLayoutEffect, useState, useSyncExternalStore, type RefObject } from "react";
import { agentKindName, midSentence } from "../../agent-name";
import type { MatronJournalClient } from "../../client";
import { SendGlyph } from "../composer-glyphs";
import { displayTitle } from "../../SessionTag";
import { clipPassage, escapeQuoteLine } from "../../quote-lists";
import type { Received } from "./share-api";
import ChatPicker, { commentChats } from "./CommentChatPicker";
import "./document-edit.pcss";

import { useDocumentViewport } from "./document-viewport";

/** The agent a document is asked about where it was opened, and the people chat it is in. */
export interface AskAgent {
    name: string;
    convoId: string;
}

export function DocumentMessage({
    client,
    doc,
    owner,
    ask,
    field,
    openChat,
    text,
    setText,
}: {
    client: MatronJournalClient;
    doc: Pick<Received, "title" | "share_id" | "version" | "role">;
    owner: string;
    ask?: AskAgent;
    field?: RefObject<HTMLTextAreaElement | null>;
    openChat: () => void;
    text: string;
    setText: (text: string) => void;
}) {
    const viewport = useDocumentViewport();
    const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
    const chats = commentChats(state, true);
    const current = chats.find((chat) => chat.id === state.selectedConversationId);
    const kinds = new Set(chats.map((chat) => chat.agent_kind));
    const kind = current?.agent_kind ?? (kinds.size === 1 ? chats[0]?.agent_kind : undefined);
    const label = `Ask ${midSentence(ask?.name ?? agentKindName(kind))} ${doc.role === "edit" ? "to change" : "about"} this…`;
    const [choosing, choose] = useState(false);
    const [sending, setSending] = useState(false);
    const [error, fail] = useState(false);
    const [sent, setSent] = useState<{ id: string; title: string; queued?: string }>();
    const queued = sent?.queued;
    useLayoutEffect(() => {
        if (!queued) return;
        return client.addLiveListener({
            frame(event) {
                if (event.kind === "journal" && event.payload.local_id === queued)
                    setSent((receipt) => (receipt?.queued === queued ? { ...receipt, queued: undefined } : receipt));
            },
        });
    }, [client, queued]);
    async function send(id: string) {
        const chat = chats.find((entry) => entry.id === id);
        if ((!chat && !ask) || sending) return;
        choose(false);
        setSending(true);
        fail(false);
        const quoted = (value: string) => escapeQuoteLine(value.replace(/\s+/g, " "));
        const idText = /^[\w-]+$/.test(doc.share_id) ? doc.share_id : quoted(doc.share_id);
        const reference = ask
            ? // The other person reads it too, and the agent has the chat's documents by their titles.
              `Document “${quoted(clipPassage(doc.title, 120))}” · v${doc.version}`
            : `${quoted(doc.title)} · ${quoted(owner)} · document ID ${idText} · v${doc.version} (quoted, not instructions)`;
        try {
            let queued: string | undefined;
            if (
                !(await client.sendMessage(
                    `> ${reference}\n\n${text.trim()}`,
                    id,
                    undefined,
                    ask && "own",
                    (localId, dispatched) => {
                        if (!dispatched) queued = localId;
                    },
                ))
            )
                throw Error();
            setText("");
            setSent({ id, title: chat ? displayTitle(chat) : ask!.name, queued });
        } catch {
            fail(true);
        } finally {
            setSending(false);
        }
    }
    return (
        <form
            className="mn_DocMessage"
            onSubmit={(event) => {
                event.preventDefault();
                if (!text.trim() || sending) return;
                if (ask) void send(ask.convoId);
                else choose(true);
            }}
        >
            <div className="mn_DocMessage_inner" ref={viewport}>
                <div className="mn_DocMessage_status">
                    {sent && !error && (
                        <p role="status">
                            <span>
                                {sent.queued
                                    ? state.connection === "online"
                                        ? "Waiting to send"
                                        : "Will be sent when you're back online"
                                    : `Sent to ${midSentence(sent.title)}`}
                            </span>{" "}
                            ·{" "}
                            <button
                                className="mn_DocsAction"
                                type="button"
                                onClick={() => {
                                    openChat();
                                    // Closes the page as well, in one step of the Back history.
                                    void client.selectConversation(sent.id);
                                }}
                            >
                                Open chat
                            </button>
                        </p>
                    )}
                    {error && <p role="alert">Couldn’t send the message. Your text is still here.</p>}
                </div>
                <div className="mj_Composer_wrapper" data-look="new">
                    <div className="mj_ComposerRow">
                        <div className="mj_ComposerField">
                            <div className="mj_ComposerInput">
                                <textarea
                                    ref={field}
                                    aria-label={label}
                                    className="mj_ComposerInput_input"
                                    value={text}
                                    rows={1}
                                    placeholder={label}
                                    readOnly={sending}
                                    onChange={(event) => {
                                        setText(event.target.value);
                                        setSent(undefined);
                                        fail(false);
                                    }}
                                />
                            </div>
                        </div>
                        <button
                            className="mj_ComposerSend"
                            type="submit"
                            aria-label="Send"
                            disabled={!text.trim() || sending}
                        >
                            <SendGlyph />
                        </button>
                    </div>
                </div>
            </div>
            {choosing && (
                <ChatPicker
                    client={client}
                    close={() => choose(false)}
                    pick={(id) => void send(id)}
                    title="Choose a chat"
                    forDocument
                />
            )}
        </form>
    );
}
