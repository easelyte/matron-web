/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new Chats look's list pieces: a chat row and the tabs and box filter above the list. They
 * live in the skin chunk, so the first load of the app does not carry them; ConversationListView
 * keeps the state and the rules and hands them in.
 */

import React from "react";

import { workerKind } from "../../client";
import type { ConversationRowActions } from "../../components";
import { BranchIcon, ConversationsIcon, KebabIcon, PinIcon, ProjectsIcon } from "../../icons";
import { pinGlyph } from "../../pins";
import { displayRawTitle, displayTitle } from "../../SessionTag";
import type { ClientState, Conversation, ConvoPin } from "../../types";
import {
    boxInitial,
    boxSlot,
    CHAT_TAB_LABELS,
    CHAT_TABS,
    type ChatTab,
    isRoomConversation,
    ROW_STATE_LABELS,
    rowState,
} from "./model";

export interface ChatRowProps {
    conversation: Conversation;
    /** The row's name: the pin label for a pin, else the conversation's title. */
    name: string;
    pin?: ConvoPin;
    pinned: boolean;
    selected: boolean;
    unread: boolean;
    overrideUnread: boolean;
    menuOpen: boolean;
    needsYou: number;
    isNew: boolean;
    timestamp: string;
    collapsedCount: number;
    collapsedUnread: boolean;
    preview: string;
    agents: ClientState["agents"];
    actions: ConversationRowActions;
}

/** One chat or room row: box avatar with the running ring, title, state line, preview, time and badges. */
export function ChatRow({
    conversation,
    name,
    pin,
    pinned,
    selected,
    unread,
    overrideUnread,
    menuOpen,
    needsYou,
    isNew,
    timestamp,
    collapsedCount,
    collapsedUnread,
    preview,
    agents,
    actions,
}: ChatRowProps): React.ReactElement {
    const boxName = agents.find((agent) => agent.device_id === conversation.agent_device_id)?.name.trim();
    const room = isRoomConversation(conversation);
    const state = rowState(conversation);
    const worker = workerKind(conversation);
    const autoTitle = conversation.auto_title;
    const mission = autoTitle && autoTitle !== conversation.title;
    const rowTitle = pin ? pin.label : mission ? displayRawTitle(autoTitle) : displayTitle(conversation);
    return (
        <div className="mj_ConversationListItem_wrapper" role="listitem">
            <button
                className={`mj_ConversationListItem mn_ChatRow${selected ? " mj_ConversationListItem_selected" : ""}`}
                type="button"
                aria-current={selected ? "page" : undefined}
                aria-label={`Open ${room ? "room" : "chat"} ${mission && !pin ? rowTitle : name}${
                    mission ? `, on mission ${displayTitle(conversation)}` : ""
                }, ${ROW_STATE_LABELS[state]}${
                    boxName ? `, on ${boxName}` : ""
                }, last activity ${timestamp}${isNew ? ", new session" : ""}${
                    needsYou > 0 ? `, ${needsYou} ${needsYou === 1 ? "item needs" : "items need"} you` : ""
                }${conversation.unread_count > 0 ? `, ${conversation.unread_count} unread` : ""}${overrideUnread ? ", marked unread" : ""}${
                    collapsedCount > 0
                        ? `, ${collapsedCount} subagent${collapsedCount === 1 ? "" : "s"} hidden${collapsedUnread ? " (unread)" : ""}`
                        : ""
                }`}
                onClick={(event) => actions.open(conversation.id, event)}
                onContextMenu={(event) => actions.contextMenu(conversation.id, event)}
                onPointerDown={(event) => actions.pointerDown(conversation.id, event)}
                onPointerMove={actions.pointerMove}
                onPointerUp={actions.pointerUp}
                onPointerCancel={actions.pointerCancel}
            >
                <span
                    className={`mn_ChatAvatar${pin || pinned ? " mn_ChatAvatar_pin" : room ? " mn_ChatAvatar_room" : ""}${
                        state === "running" ? " mn_ChatAvatar_running" : ""
                    }`}
                    data-box={boxName && !room && !pin && !pinned ? boxSlot(boxName) : undefined}
                    aria-hidden="true"
                >
                    {pin ? pinGlyph(pin) : pinned ? <PinIcon /> : room ? <ConversationsIcon /> : boxInitial(boxName)}
                </span>
                <span className={`mn_ChatRow_text${unread ? " mn_ChatRow_unread" : ""}`}>
                    {/* The avatar carries the box, so the title goes without the box tag. */}
                    <span
                        className="mn_ChatRow_title"
                        title={mission && !pin ? rowTitle : name}
                        data-testid="conversation-name"
                    >
                        {rowTitle}
                    </span>
                    <span className="mn_ChatRow_meta">
                        <span className={`mn_ChatRow_state mn_ChatRow_state_${state}`}>{ROW_STATE_LABELS[state]}</span>
                        {boxName && (
                            <span className="mn_ChatRow_box" data-box={boxSlot(boxName)}>
                                {boxName}
                            </span>
                        )}
                        {worker && <span className="mn_ChatRow_agent">{worker === "codex" ? "Codex" : "Claude"}</span>}
                    </span>
                    {mission && (
                        <span className="mn_ChatRow_mission" aria-hidden="true">
                            <ProjectsIcon />
                            <span>{displayTitle(conversation)}</span>
                        </span>
                    )}
                    {(pin || preview) && (
                        <span className="mn_ChatRow_preview" title={pin ? displayTitle(conversation) : preview}>
                            {pin ? displayTitle(conversation) : preview}
                        </span>
                    )}
                </span>
                <span className="mn_ChatRow_side">
                    <span className="mn_ChatRow_time">{timestamp}</span>
                    {(isNew || needsYou > 0 || conversation.unread_count > 0 || overrideUnread) && (
                        <span className="mn_ChatRow_badges">
                            {isNew && (
                                <span className="mn_ChatRow_new" aria-hidden="true">
                                    New
                                </span>
                            )}
                            {needsYou > 0 && (
                                <span className="mn_ChatRow_needs" aria-hidden="true">
                                    ? {needsYou}
                                </span>
                            )}
                            {conversation.unread_count > 0 ? (
                                <span className="mn_ChatRow_unreadCount" aria-hidden="true">
                                    {conversation.unread_count}
                                </span>
                            ) : overrideUnread ? (
                                <span className="mn_ChatRow_unreadDot" aria-hidden="true" />
                            ) : null}
                        </span>
                    )}
                    {collapsedCount > 0 && (
                        <span
                            className={`mn_ChatRow_subs${collapsedUnread ? " mn_ChatRow_subs_unread" : ""}`}
                            aria-hidden="true"
                        >
                            <BranchIcon aria-hidden />
                            {collapsedCount}
                        </span>
                    )}
                </span>
            </button>
            <button
                className="mj_ConversationMenu_trigger"
                type="button"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label="Conversation options"
                ref={(element) => actions.menuTrigger(conversation.id, element)}
                onClick={(event) => actions.menuButton(conversation.id, event)}
            >
                <KebabIcon />
            </button>
        </div>
    );
}

export interface ChatListFiltersProps {
    tab: ChatTab;
    /** The count beside each tab; null or 0 shows none. */
    counts: Record<ChatTab, number | null>;
    onTab: (tab: ChatTab) => void;
    /** The boxes with a chat in the list; the filter row shows only when there are two or more. */
    boxes: { id: number; name: string }[];
    box: number | null;
    onBox: (box: number | null) => void;
}

/** The tabs (All, Needs you, Rooms, Archived) and the box filter row under the search field. */
export function ChatListFilters({ tab, counts, onTab, boxes, box, onBox }: ChatListFiltersProps): React.ReactElement {
    return (
        <>
            <div className="mn_ChatTabs" role="group" aria-label="Filter chats">
                {CHAT_TABS.map((key) => (
                    <button
                        key={key}
                        type="button"
                        data-tab={key}
                        className="mn_ChatTabs_tab"
                        aria-pressed={tab === key}
                        aria-label={counts[key] ? `${CHAT_TAB_LABELS[key]}, ${counts[key]}` : CHAT_TAB_LABELS[key]}
                        onClick={(event) => {
                            onTab(key);
                            event.currentTarget.focus({ preventScroll: true });
                        }}
                    >
                        {CHAT_TAB_LABELS[key]}
                        {counts[key] ? <span className="mn_ChatTabs_count">{counts[key]}</span> : null}
                    </button>
                ))}
            </div>
            {boxes.length > 1 && (
                <div className="mn_BoxFilter" role="group" aria-label="Filter by box">
                    <span className="mn_BoxFilter_label" aria-hidden="true">
                        Box
                    </span>
                    {[{ id: null, name: "All" } as { id: number | null; name: string }, ...boxes].map((entry) => (
                        <button
                            key={entry.id ?? "all"}
                            type="button"
                            className="mn_BoxFilter_chip"
                            aria-pressed={box === entry.id}
                            onClick={() => onBox(entry.id)}
                        >
                            {entry.name}
                        </button>
                    ))}
                </div>
            )}
        </>
    );
}
