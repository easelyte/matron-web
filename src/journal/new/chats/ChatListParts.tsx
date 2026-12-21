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

import { snippetText } from "../../plain-text";
import React from "react";

import { splitTitle } from "../../boxes";
import { dateTimeFormat } from "../../date-format";
import { workerKind } from "../../client";
import type { ConversationRowActions } from "../../components";
import { trackOpeningPointer } from "../../use-dismissable-popover";
import { BranchIcon, ChevronLeftIcon, ChevronRightIcon, Icon, KebabIcon, PinIcon } from "../../icons";
import { pinGlyph } from "../../pins";
import { displayRawTitle, displayTitle } from "../../SessionTag";
import type { ClientState, Conversation, ConvoPin } from "../../types";
import type { MatronJournalClient } from "../../client";
import { Avatar } from "../../Avatar";
import { V6Icon } from "../../v6-icons";
import { CoordinatorAvatar } from "../../CoordinatorAvatar";
import { PrototypeIcon } from "../prototype-icon";
import { CoordinatorIcon } from "../shell/rail-icons";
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
    /** Last activity and its displayed relative age; absent shows the clock label. */
    lastTs?: number;
    age?: string;
    subagentCount: number;
    runningSubagents: number;
    /** The agent still works in the background (workingInBackground at the list's clock). */
    background?: boolean;
    unreadCount: number;
    preview: string;
    agents: ClientState["agents"];
    coordinator?: boolean;
    boxAvatar?: string | null;
    client?: MatronJournalClient;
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
    lastTs,
    age,
    subagentCount,
    runningSubagents,
    background = false,
    unreadCount,
    preview,
    agents,
    coordinator,
    boxAvatar,
    client,
    actions,
}: ChatRowProps): React.ReactElement {
    const room = isRoomConversation(conversation);
    const boxName =
        room || coordinator
            ? undefined
            : agents.find((agent) => agent.device_id === conversation.agent_device_id)?.name?.trim() ||
              conversation.agent_device_name?.trim() ||
              undefined;
    const relative = lastTs !== undefined && age !== undefined && Number.isFinite(lastTs);
    const state = rowState(conversation);
    const worker = workerKind(conversation);
    const autoTitle = conversation.auto_title?.trim();
    const retitled = Boolean(autoTitle && autoTitle !== conversation.title.trim());
    // The snapshot's title is the current mission's label; auto_title is only the chat topic.
    // Older snapshots have no mission number, so keep the retitle fallback.
    const missionNum = conversation.mission_num ?? null;
    const topic = retitled && autoTitle ? displayRawTitle(autoTitle) : displayTitle(conversation);
    const rowTitle = coordinator ? "Coordinator" : pin ? pin.label : topic;
    // A chat titled by its mission and no topic of its own would show the name twice.
    const missionTitle = missionNum || retitled ? splitTitle(conversation.title.trim()).title.trim() : "";
    const missionName = missionTitle && missionTitle !== splitTitle(rowTitle.trim()).title.trim() ? missionTitle : "";
    const hasPreview = Boolean(pin || preview);
    const previewText = pin ? displayTitle(conversation) : preview && snippetText(preview);
    const slot = boxName ? boxSlot(boxName) : undefined;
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
                aria-label={`Open ${room ? "room" : "chat"} ${retitled && !pin && !coordinator ? rowTitle : name}${
                    missionName ? `, on mission ${missionName}` : ""
                }, ${ROW_STATE_LABELS[state]}${background ? ", working in the background" : ""}${
                    boxName ? `, on ${boxName}` : ""
                }, last activity ${timestamp}${isNew ? ", new session" : ""}${
                    needsYou > 0 ? `, ${needsYou} ${needsYou === 1 ? "item needs" : "items need"} you` : ""
                }${unreadCount > 0 ? `, ${unreadCount} unread` : ""}${overrideUnread ? ", marked unread" : ""}`}
                onClick={(event) => actions.open(conversation.id, event)}
                onContextMenu={(event) => actions.contextMenu(conversation.id, event)}
                onPointerDown={(event) => actions.pointerDown(conversation.id, event)}
                onPointerMove={actions.pointerMove}
                onPointerUp={actions.pointerUp}
                onPointerCancel={actions.pointerCancel}
            >
                <span
                    className={`mn_ChatAvatar${coordinator ? " mn_CoordinatorAvatar" : pin || pinned ? " mn_ChatAvatar_pin" : room ? " mn_ChatAvatar_room" : ""}${
                        state === "running"
                            ? " mn_ChatAvatar_running"
                            : background
                              ? " mn_ChatAvatar_running mn_ChatAvatar_background"
                              : ""
                    }`}
                    data-box={boxName && !room && !pin && !pinned ? slot : undefined}
                    aria-hidden="true"
                >
                    {coordinator ? (
                        <CoordinatorAvatar client={client} fallback={CoordinatorIcon} />
                    ) : (
                        <Avatar
                            client={client}
                            mediaId={room ? undefined : boxAvatar}
                            fallback={
                                pin ? (
                                    conversation.parent_convo_id && !pin.emoji.trim() ? (
                                        <V6Icon name="branch" />
                                    ) : (
                                        pinGlyph(pin)
                                    )
                                ) : pinned ? (
                                    <PinIcon />
                                ) : room ? (
                                    <PrototypeIcon name="agentRoom" />
                                ) : conversation.parent_convo_id ? (
                                    <V6Icon name="branch" />
                                ) : (
                                    boxInitial(boxName)
                                )
                            }
                        />
                    )}
                </span>
                <span className={`mn_ChatRow_text${unread ? " mn_ChatRow_unread" : ""}`}>
                    {/* The avatar carries the box, so the title goes without the box tag. */}
                    <span
                        className="mn_ChatRow_title"
                        title={retitled && !pin && !coordinator ? rowTitle : name}
                        data-testid="conversation-name"
                    >
                        {rowTitle}
                    </span>
                    <span className="mn_ChatRow_meta">
                        <span
                            className={`mn_ChatRow_state mn_ChatRow_state_${state}`}
                            role="img"
                            aria-label={ROW_STATE_LABELS[state]}
                            title={ROW_STATE_LABELS[state]}
                        />
                        {boxName && (
                            <span className="mn_ChatRow_box" data-box={slot}>
                                <span>{boxName}</span>
                            </span>
                        )}
                        {worker && <span className="mn_ChatRow_agent">{worker === "codex" ? "Codex" : "Claude"}</span>}
                        {missionName && (
                            // Inside the row's button, so not a control of its own: a click opens
                            // the mission. The row's spoken label names the mission.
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
                        )}
                    </span>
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
                                    {unreadCount}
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
