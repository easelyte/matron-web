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

import { rowPreviewText } from "../../plain-text";
import React from "react";

import { conversationBox } from "../../boxes";
import { workerKind } from "../../client";
import { dateTimeFormat } from "../../date-format";
import type { ConversationRowActions } from "../../components";
import { trackOpeningPointer } from "../../use-dismissable-popover";
import { DeviceZone } from "../../use-minute-clock";
import { BranchIcon, ChevronLeftIcon, ChevronRightIcon, Icon, KebabIcon, PinIcon } from "../../icons";
import { chatRowTitle, newRawChatTitle } from "./titles";
import type { ClientState, Conversation, ConvoPin } from "../../types";
import { CHAT_TAB_LABELS, CHAT_TABS, type ChatTab, isRoomConversation, ROW_STATE_LABELS, rowState } from "./model";

export interface ChatRowProps {
    conversation: Conversation;
    pin?: ConvoPin;
    pinned: boolean;
    selected: boolean;
    unread: boolean;
    overrideUnread: boolean;
    menuOpen: boolean;
    needsYou: number;
    isNew: boolean;
    timestamp: string;
    /** Last activity and its displayed relative age; absent shows the clock label. */
    lastTs?: number;
    age?: string;
    subagentCount: number;
    runningSubagents: number;
    /** The agent still works in the background (workingInBackground at the list's clock). */
    background?: boolean;
    unreadCount: number;
    quiet: boolean;
    preview: string;
    agents: ClientState["agents"];
    coordinator?: boolean;
    actions: ConversationRowActions;
}

const metaSeparator = (
    <span className="mn_ChatRow_separator" aria-hidden="true">
        ·
    </span>
);

export type ChatRowLinesInput = Pick<
    ChatRowProps,
    "conversation" | "pin" | "coordinator" | "agents" | "preview" | "subagentCount"
>;

/** What a row's lines say, and which of them it has: a row's height follows from that. */
export function chatRowLines({ conversation, pin, coordinator, agents, preview, subagentCount }: ChatRowLinesInput): {
    room: boolean;
    boxName: string | undefined;
    agent: string | undefined;
    rowTitle: string;
    missionNum: Conversation["mission_num"];
    missionName: string;
    previewText: string;
    hasPreview: boolean;
    hasMeta: boolean;
} {
    const room = isRoomConversation(conversation);
    const boxName =
        room && !coordinator
            ? undefined
            : conversationBox(conversation, agents)?.name?.trim() || conversation.agent_device_name?.trim();
    const agent = coordinator ? "Claude" : !room && workerKind(conversation) === "codex" ? "Codex" : undefined;
    const rowTitle = chatRowTitle(conversation, pin?.label, coordinator);
    // A changed topic can identify the mission label even on snapshots without a mission number.
    const missionNum = conversation.mission_num;
    const snapshotTitle = newRawChatTitle(conversation.title);
    const missionName =
        snapshotTitle !== rowTitle && (missionNum || (!room && !pin && !coordinator)) ? snapshotTitle : "";
    const previewText =
        pin && !missionName && snapshotTitle && snapshotTitle !== rowTitle ? snapshotTitle : rowPreviewText(preview);
    const hasPreview = Boolean(previewText);
    const hasMeta = Boolean(boxName || missionName || agent || (subagentCount > 0 && !hasPreview));
    return { room, boxName, agent, rowTitle, missionNum, missionName, previewText, hasPreview, hasMeta };
}

/** One chat or room row with a title, state, preview, time and badges. */
export function ChatRow({
    conversation,
    pin,
    pinned,
    selected,
    unread,
    overrideUnread,
    menuOpen,
    needsYou,
    isNew,
    timestamp,
    lastTs,
    age,
    subagentCount,
    runningSubagents,
    background = false,
    unreadCount,
    quiet,
    preview,
    agents,
    coordinator,
    actions,
}: ChatRowProps): React.ReactElement {
    React.useContext(DeviceZone);
    const { room, boxName, agent, rowTitle, missionNum, missionName, previewText, hasPreview, hasMeta } = chatRowLines({
        conversation,
        pin,
        coordinator,
        agents,
        preview,
        subagentCount,
    });
    const relative = lastTs !== undefined && age !== undefined && Number.isFinite(lastTs);
    const state = rowState(conversation);
    const pinEmoji = pin?.emoji.trim();
    const glyph = pinEmoji || (conversation.parent_convo_id ? <BranchIcon /> : (pin || pinned) && <PinIcon />);
    const stateDot = (
        <span
            className={`mn_ChatRow_state mn_ChatRow_state_${state}${background ? " mn_ChatRow_state_background" : ""}`}
            role="img"
            aria-label={ROW_STATE_LABELS[state]}
            title={ROW_STATE_LABELS[state]}
        />
    );
    const hasBadges = isNew || needsYou > 0 || unreadCount > 0 || overrideUnread;
    return (
        <div
            className="mj_ConversationListItem_wrapper"
            role="listitem"
            style={
                subagentCount > 0
                    ? ({ "--mn-subs-digits": String(subagentCount).length } as React.CSSProperties)
                    : undefined
            }
        >
            <button
                className={`mj_ConversationListItem mn_ChatRow${selected ? " mj_ConversationListItem_selected" : ""}`}
                type="button"
                aria-current={selected ? "page" : undefined}
                aria-label={`Open ${room ? "room" : "chat"} ${rowTitle}${
                    missionName ? `, on mission ${missionName}` : ""
                }, ${ROW_STATE_LABELS[state]}${background ? ", working in the background" : ""}${
                    agent ? `, ${agent}` : ""
                }${boxName ? `, on ${boxName}` : ""}, last activity ${timestamp}${isNew ? ", new session" : ""}${
                    needsYou > 0 ? `, ${needsYou} ${needsYou === 1 ? "item needs" : "items need"} you` : ""
                }${unreadCount > 0 ? `, ${unreadCount} unread` : ""}${overrideUnread ? ", marked unread" : ""}`}
                onClick={(event) => actions.open(conversation.id, event)}
                onContextMenu={(event) => actions.contextMenu(conversation.id, event)}
                onPointerDown={(event) => actions.pointerDown(conversation.id, event)}
                onPointerMove={actions.pointerMove}
                onPointerUp={actions.pointerUp}
                onPointerCancel={actions.pointerCancel}
            >
                <span className={`mn_ChatRow_text${unread ? " mn_ChatRow_unread" : ""}`}>
                    <span className="mn_ChatRow_title" title={rowTitle} data-testid="conversation-name">
                        {glyph && (
                            <span className="mn_ChatRow_glyph" aria-hidden="true">
                                {glyph}
                            </span>
                        )}
                        {!hasMeta && stateDot}
                        <span className="mn_ChatRow_titleLabel">{rowTitle}</span>
                    </span>
                    {hasMeta && (
                        <span className="mn_ChatRow_meta">
                            {stateDot}
                            {agent && <span className="mn_ChatRow_agent">{agent}</span>}
                            {agent && boxName && metaSeparator}
                            {boxName && <span className="mn_ChatRow_box">{boxName}</span>}
                            {missionName && (
                                <>
                                    {(boxName || agent) && metaSeparator}
                                    {/* A pointer can open the mission from inside the row. The row's
                                        accessible name includes the mission. */}
                                    <span
                                        className={`mn_ChatRow_mission${missionNum ? " mn_ChatRow_mission_link" : ""}`}
                                        aria-hidden="true"
                                        title={missionName}
                                        onClick={
                                            missionNum
                                                ? (event) => {
                                                      event.stopPropagation();
                                                      actions.openMission(missionNum);
                                                  }
                                                : undefined
                                        }
                                    >
                                        {missionName}
                                    </span>
                                </>
                            )}
                        </span>
                    )}
                    {hasPreview && (
                        <span className="mn_ChatRow_preview" title={previewText}>
                            {previewText}
                        </span>
                    )}
                </span>
                <span className="mn_ChatRow_side">
                    <span
                        className="mn_ChatRow_time"
                        title={
                            relative
                                ? dateTimeFormat(undefined, {
                                      dateStyle: "medium",
                                      timeStyle: "short",
                                  }).format(lastTs)
                                : undefined
                        }
                    >
                        {relative ? age : timestamp}
                    </span>
                    {hasBadges && (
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
                            {unreadCount > 0 ? (
                                <span className="mn_ChatRow_unreadCount" aria-hidden="true">
                                    {quiet && unreadCount > 9 ? "9+" : unreadCount}
                                </span>
                            ) : overrideUnread ? (
                                <span className="mn_ChatRow_unreadDot" aria-hidden="true" />
                            ) : null}
                        </span>
                    )}
                </span>
            </button>
            {subagentCount > 0 && (
                <button
                    className={
                        "mn_ChatRow_subs mn_ChatRow_subs_button" +
                        (runningSubagents ? " mn_ChatRow_subs_running" : "") +
                        (!hasPreview ? " mn_ChatRow_subs_noPreview" : "") +
                        (!hasPreview && hasBadges ? " mn_ChatRow_subs_besideBadges" : "")
                    }
                    type="button"
                    aria-label={
                        subagentCount +
                        (subagentCount === 1 ? " subagent, " : " subagents, ") +
                        runningSubagents +
                        " running"
                    }
                    onClick={() => actions.openSubagents(conversation.id)}
                >
                    <BranchIcon aria-hidden />
                    {subagentCount}
                </button>
            )}
            <button
                className="mj_ConversationMenu_trigger"
                type="button"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label="Conversation options"
                onPointerDown={trackOpeningPointer}
                onPointerCancel={trackOpeningPointer}
                onClick={(event) => actions.menuButton(conversation.id, event)}
            >
                <KebabIcon />
            </button>
        </div>
    );
}

/** Rooms and Archived always show their count, even 0; Needs you only above 0; All never. */
function shownCount(tab: ChatTab, count: number | null): number | null {
    if (count === null) return null;
    return tab === "rooms" || tab === "archived" || count > 0 ? count : null;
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
    const scroller = React.useRef<HTMLDivElement>(null);
    const [more, setMore] = React.useState({ left: false, right: false });
    const measure = React.useCallback((): void => {
        const element = scroller.current;
        if (!element) return;
        const left = element.scrollLeft > 2;
        const right = element.scrollLeft + element.clientWidth < element.scrollWidth - 2;
        setMore((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
    }, []);
    const chipCount = boxes.length;
    React.useLayoutEffect(() => {
        measure();
        const element = scroller.current;
        if (!element || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => observer.disconnect();
    }, [measure, chipCount]);
    const scrollBy = (direction: -1 | 1): void => {
        const element = scroller.current;
        if (!element) return;
        element.scrollBy({ left: direction * Math.max(120, element.clientWidth * 0.7) });
        measure();
    };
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
                        aria-label={
                            shownCount(key, counts[key]) !== null
                                ? `${CHAT_TAB_LABELS[key]}, ${counts[key]}`
                                : CHAT_TAB_LABELS[key]
                        }
                        onClick={(event) => {
                            onTab(key);
                            event.currentTarget.focus({ preventScroll: true });
                        }}
                    >
                        {CHAT_TAB_LABELS[key]}
                        {shownCount(key, counts[key]) !== null && (
                            <span className="mn_ChatTabs_count">{counts[key]}</span>
                        )}
                    </button>
                ))}
            </div>
            {boxes.length > 1 && (
                <div className="mn_BoxFilter_wrap">
                    <div
                        className="mn_BoxFilter"
                        role="group"
                        aria-label="Filter by box"
                        ref={scroller}
                        onScroll={measure}
                    >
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
                    {more.left && (
                        <button
                            type="button"
                            className="mn_BoxFilter_arrow mn_BoxFilter_arrow_left"
                            aria-label="Scroll boxes left"
                            onClick={() => scrollBy(-1)}
                        >
                            <ChevronLeftIcon aria-hidden />
                        </button>
                    )}
                    {more.right && (
                        <button
                            type="button"
                            className="mn_BoxFilter_arrow mn_BoxFilter_arrow_right"
                            aria-label="Scroll boxes right"
                            onClick={() => scrollBy(1)}
                        >
                            <ChevronRightIcon aria-hidden />
                        </button>
                    )}
                </div>
            )}
        </>
    );
}

/** The new-look New chat button's glyph and word. */
export function NewChatLabel(): React.ReactElement {
    return (
        <>
            <Icon>
                <path d="M12 5v14M5 12h14" />
            </Icon>
            <span className="mn_ChatList_newText">New</span>
        </>
    );
}

export function MorePinsButton({
    expanded,
    hidden,
    onClick,
}: {
    expanded: boolean;
    hidden: number;
    onClick: () => void;
}): React.ReactElement {
    return (
        <button
            type="button"
            className="mn_ChatList_morePins"
            aria-expanded={expanded}
            aria-controls="mn-chat-list-pins"
            onClick={onClick}
        >
            {expanded ? "Fewer pinned" : `More pinned (${hidden})`}
        </button>
    );
}

/** The new tabs' empty states once no visible rows remain. */
export function ChatListEmpty({
    tab,
    query,
    activeBox,
    hasPins,
}: {
    tab: ChatTab;
    query: string;
    activeBox: number | null;
    hasPins: boolean;
}): React.ReactElement | null {
    const filtered = query.trim() || activeBox !== null;
    let message: string;
    if (tab === "needs") message = filtered ? "No chats match." : "No chat needs you.";
    else if (tab === "rooms") message = filtered ? "No rooms match." : "No rooms yet.";
    else if (tab === "all" && activeBox !== null && !hasPins) message = "No chats on this box.";
    else return null;
    return <p className="mj_ConversationListEmpty">{message}</p>;
}
