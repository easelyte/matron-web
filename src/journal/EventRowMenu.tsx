/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { copyText } from "./clipboard";
import type { RowContextMenu } from "./context-menu";
import { copyFeedback, useFeedback } from "./feedback";
import { ClipboardIcon, CodeBracketsIcon, MarkdownIcon } from "./icons";
import { ReplyIcon } from "./reply-icon";
import { markdownToPlainText } from "./markdown";
import { asString, type JournalEvent } from "./types";
import "./new/chats/event-row-menu.pcss";

export function EventRowMenu({
    menu,
    newLook,
    voiceWords,
    onSource,
    onReply,
}: {
    menu: RowContextMenu<JournalEvent>;
    newLook: boolean;
    /** The words a voice note's bubble shows; the note offers Copy for them. */
    voiceWords?: string;
    onSource: (event: JournalEvent, opener: HTMLElement | null) => void;
    /** Reply with a quote of the message; absent where nothing can be sent (a read-only chat). */
    onReply?: (event: JournalEvent) => void;
}): React.ReactElement | null {
    const feedback = useFeedback();
    if (!menu.state) return null;
    const { target, left, top } = menu.state;
    return (
        <div
            className={`mj_HeaderMenu mj_EventRowMenu${newLook ? "" : " mn_Menu_opaque"}`}
            data-look={newLook ? "new" : undefined}
            role="menu"
            ref={menu.menuRef}
            style={{ position: "fixed", left: left, top: top }}
            onKeyDown={menu.menuKeyDown}
        >
            {target.type === "text" && (
                <>
                    {onReply && asString(target.payload.body).trim() && (
                        <button
                            className="mj_ConversationMenu_item"
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                onReply(target);
                                menu.close();
                            }}
                        >
                            <ReplyIcon aria-hidden />
                            <span>Reply</span>
                        </button>
                    )}
                    {/* Copy = readable plain text (markdown stripped); the raw markdown
                    SOURCE is offered separately below (§10.7 icon per row). */}
                    <button
                        className="mj_ConversationMenu_item"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            void copyText(markdownToPlainText(asString(target.payload.body))).then((ok) =>
                                feedback?.(copyFeedback(ok)),
                            );
                            menu.close();
                        }}
                    >
                        <ClipboardIcon aria-hidden />
                        <span>Copy</span>
                    </button>
                    <button
                        className="mj_ConversationMenu_item"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            // The journal stores the markdown source in payload.body.
                            void copyText(asString(target.payload.body)).then((ok) => feedback?.(copyFeedback(ok)));
                            menu.close();
                        }}
                    >
                        <MarkdownIcon aria-hidden />
                        <span>Copy as Markdown</span>
                    </button>
                    <div className="mj_MenuSeparator" role="separator" />
                </>
            )}
            {voiceWords && (
                <>
                    <button
                        className="mj_ConversationMenu_item"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            void copyText(voiceWords).then((ok) => feedback?.(copyFeedback(ok)));
                            menu.close();
                        }}
                    >
                        <ClipboardIcon aria-hidden />
                        <span>Copy</span>
                    </button>
                    <div className="mj_MenuSeparator" role="separator" />
                </>
            )}
            <button
                className="mj_ConversationMenu_item"
                type="button"
                role="menuitem"
                onClick={() => {
                    onSource(target, menu.openerRef.current);
                    menu.close();
                }}
            >
                <CodeBracketsIcon aria-hidden />
                <span>View source</span>
            </button>
        </div>
    );
}
