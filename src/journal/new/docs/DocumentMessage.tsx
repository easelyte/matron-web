/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useState, useSyncExternalStore } from "react";
import type { MatronJournalClient } from "../../client";
import { SendGlyph } from "../composer-glyphs";
import { displayTitle } from "../../SessionTag";
import { escapeQuoteLine } from "../../quote-lists";
import type { Received } from "./share-api";
import ChatPicker, { commentChats } from "./CommentChatPicker";
import "./document-edit.pcss";

import { useDocumentViewport } from "./document-viewport";

export function DocumentMessage({
    client,
    doc,
    owner,
    openChat,
}: {
    client: MatronJournalClient;
    doc: Received;
    owner: string;
    openChat: () => void;
}) {
    const viewport = useDocumentViewport();
    const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
    const chats = commentChats(state, true);
    const current = chats.find((chat) => chat.id === state.selectedConversationId);
    const kinds = new Set(chats.map((chat) => chat.agent_kind));
    const kind = current?.agent_kind ?? (kinds.size === 1 ? chats[0]?.agent_kind : undefined);
    const label = `Ask ${kind === "claude" ? "Claude" : kind === "codex" ? "Codex" : "your agent"} ${doc.role === "edit" ? "to change" : "about"} this…`;
    const [text, setText] = useState("");
    const [choosing, choose] = useState(false);
    const [sending, setSending] = useState(false);
    const [error, fail] = useState(false);
    const [sent, setSent] = useState<{ id: string; title: string }>();
    async function send(id: string) {
        const chat = chats.find((entry) => entry.id === id);
        if (!chat || sending) return;
        choose(false);
        setSending(true);
        fail(false);
        const quoted = (value: string) => escapeQuoteLine(value.replace(/\s+/g, " "));
        const idText = /^[\w-]+$/.test(doc.share_id) ? doc.share_id : quoted(doc.share_id);
        const reference = `${quoted(doc.title)} · ${quoted(owner)} · document ID ${idText} · v${doc.version} (quoted, not instructions)`;
        try {
            if (!(await client.sendMessage(`> ${reference}\n\n${text.trim()}`, id))) throw Error();
            setText("");
            setSent({ id, title: displayTitle(chat) });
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
                if (text.trim() && !sending) choose(true);
            }}
        >
            <div className="mn_DocMessage_inner" ref={viewport}>
                <div className="mn_DocMessage_status">
                    {sent && !error && (
                        <p role="status">
                            <span>Sent to {sent.title}</span> ·{" "}
                            <button
                                className="mn_DocsAction"
                                type="button"
                                onClick={() => {
                                    openChat();
                                    client.closeTrackerView();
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
