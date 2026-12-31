/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { copyText } from "./clipboard";
import { copyMessage } from "./copy-message";
import type { RowContextMenu } from "./context-menu";
import { copyFeedback, useFeedback } from "./feedback";
import { ClipboardIcon, CodeBracketsIcon, MarkdownIcon, SelectTextIcon } from "./icons";
import { ReplyIcon } from "./reply-icon";
import { asString, type JournalEvent } from "./types";
import "./new/chats/event-row-menu.pcss";

export function EventRowMenu({
    menu,
    newLook,
    voiceWords,
    onSource,
    onReply,
    first,
}: {
    menu: RowContextMenu<JournalEvent>;
    newLook: boolean;
    /** The words a voice note's bubble shows; the note offers Copy for them. */
    voiceWords?: string;
    /** Absent where the chat has no place to show it. */
    onSource?: (event: JournalEvent, opener: HTMLElement | null) => void;
    /** Reply with a quote of the message; absent where nothing can be sent (a read-only chat). */
    onReply?: (event: JournalEvent) => void;
    /** What this chat offers before all else. */
    first?: { label: string; icon: React.ReactNode; run: (event: JournalEvent) => void };
}): React.ReactElement | null {
    const feedback = useFeedback();
    if (!menu.state) return null;
    const { target, left, top } = menu.state;
    const markdown =
        newLook && target.type === "text" && window.matchMedia?.("(pointer: coarse)").matches
            ? menu.openerRef.current?.querySelector<HTMLElement>(".mj_Markdown")
            : null;
    // A collapsed notice hides its body inside a closed <details>.
    const selectable = markdown && !markdown.closest("details:not([open])") ? markdown : null;
    return (
        <div
            className={`mj_HeaderMenu mj_EventRowMenu${newLook ? "" : " mn_Menu_opaque"}`}
            data-look={newLook ? "new" : undefined}
            role="menu"
            ref={menu.menuRef}
            style={{ position: "fixed", left: left, top: top }}
            onKeyDown={menu.menuKeyDown}
        >
            {first && (
                <button
                    className="mj_ConversationMenu_item"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                        first.run(target);
                        menu.close();
                    }}
                >
                    {first.icon}
                    <span dir="auto">{first.label}</span>
                </button>
            )}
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
                    <button
                        className="mj_ConversationMenu_item"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            void copyMessage(asString(target.payload.body)).then((ok) => feedback?.(copyFeedback(ok)));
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
                    {selectable && (
                        <button
                            className="mj_ConversationMenu_item"
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                menu.close();
                                menu.selectText(selectable);
                            }}
                        >
                            <SelectTextIcon aria-hidden />
                            <span>Select text</span>
                        </button>
                    )}
                    {onSource && <div className="mj_MenuSeparator" role="separator" />}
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
            {onSource && (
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
            )}
        </div>
    );
}
