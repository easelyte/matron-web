/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The pieces only the new chat screen renders: the header's avatar and second line, its search
 * button, and the Send glyph. The current components place them, through the skin context, when
 * the Chats look is on; with the look off none of this is loaded.
 */

import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { PrototypeIcon } from "../prototype-icon";

import type { MatronJournalClient } from "../../client";
import {
    ClipboardIcon,
    CloseIcon,
    CompactIcon,
    CompressIcon,
    RingIcon,
    Icon,
    MediaBrowserIcon,
    SearchIcon,
} from "../../icons";
import { copyMessage } from "../../copy-message";
import { LatestAgentReply } from "../../chats-look";
import { copyFeedback, useFeedback } from "../../feedback";
import { requestQuoteReply } from "../../quote-reply";
import { ReplyIcon } from "../../reply-icon";
import {
    compactTokens,
    formatSampleAge,
    isSampleStale,
    normalizePercent,
    resetDisplay,
    resetTitle,
    sampleAgeMs,
    usageLevel,
} from "../../status";
import { isWeekLine, weeklyForBox } from "../boxes/model";
import {
    type BoxStatus,
    type ClientState,
    type Conversation,
    displaySender,
    type JournalEvent,
    type SessionStatus,
} from "../../types";
import { NeedsYouBadge } from "../../tracker/glyphs";
import { type OpeningTap, trackOpeningPointer } from "../../use-dismissable-popover";
import { useSessionStatusSheet } from "./use-session-status-sheet";
import type { SessionStatusSheetProps } from "./SessionStatusSheet";
import { Avatar } from "../../Avatar";
import { CoordinatorAvatar } from "../../CoordinatorAvatar";
import { CoordinatorIcon } from "../shell/rail-icons";
import { boxInitial, boxSlot, isRoomConversation } from "./model";
import { chatHeaderModel, eventAgentName, modelEffortLine, streamAgentName } from "./screen-model";
import { workerKind } from "../../client";
import type { RoomSenderLabel } from "../../room-sender";

/** Mount with the chat skin so a transcript needs only one deferred Reply layer. */
export function MessageCornerActions({
    event,
    reply,
    copy,
    body,
}: {
    event: JournalEvent;
    reply: boolean;
    copy: boolean;
    body: string;
}): React.ReactElement {
    const feedback = useFeedback();
    const latest = React.useContext(LatestAgentReply) === event.seq;
    return (
        <span className="mj_MessageActions">
            {reply && (
                <button
                    type="button"
                    className="mj_QuoteReplyHover mj_QuoteReplyCorner mj_MessageCorner"
                    aria-label="Reply"
                    title="Reply"
                    onClick={({ currentTarget }) => requestQuoteReply(event, currentTarget)}
                >
                    <ReplyIcon aria-hidden />
                </button>
            )}
            {copy && (
                <button
                    type="button"
                    className="mj_CopyMessageCorner mj_MessageCorner"
                    data-latest={latest || undefined}
                    aria-label="Copy message"
                    title="Copy message"
                    onClick={() => void copyMessage(body).then((ok) => feedback?.(copyFeedback(ok)))}
                >
                    <ClipboardIcon aria-hidden />
                </button>
            )}
        </span>
    );
}

/**
 * The chat's 36px avatar: a box or Coordinator picture, or the room glyph, with a ring while running.
 */
export function ChatAvatar({
    client,
    boxAvatar,
    room = false,
    peopleRoom = false,
    coordinator = false,
    running = false,
}: {
    client?: MatronJournalClient;
    boxAvatar?: string | null;
    room?: boolean;
    peopleRoom?: boolean;
    coordinator?: boolean;
    running?: boolean;
}): React.ReactElement | null {
    if (!coordinator && !room && !boxAvatar) return null;
    return (
        <span
            className={`mn_ChatAvatar${coordinator ? " mn_CoordinatorAvatar" : ""}${room ? " mn_ChatAvatar_room" : ""}${running ? " mn_RunRing" : ""}`}
            aria-hidden="true"
        >
            {coordinator ? (
                <CoordinatorAvatar client={client} fallback={CoordinatorIcon} />
            ) : room ? (
                <PrototypeIcon name={peopleRoom ? "users" : "agentRoom"} />
            ) : (
                <Avatar client={client} mediaId={boxAvatar} />
            )}
        </span>
    );
}

/** The phone's existing avatar is the entry point; the modal is fetched only on the first tap. */
export function PhoneStatusAvatar({
    avatar,
    ...props
}: Omit<SessionStatusSheetProps, "onClose"> & { avatar: React.ReactNode }): React.ReactElement {
    const tapRef = useRef<OpeningTap | null>(null);
    const { Sheet, open, show, close } = useSessionStatusSheet(tapRef);
    return (
        <>
            <button
                type="button"
                className="mn_ChatStatusAvatar"
                aria-label="Session status"
                aria-haspopup="dialog"
                aria-expanded={open}
                onPointerDown={trackOpeningPointer}
                onPointerCancel={trackOpeningPointer}
                onClick={(event) => show(event, event.currentTarget)}
            >
                {avatar}
            </button>
            {open && Sheet && <Sheet {...props} onClose={close} />}
        </>
    );
}

/**
 * The header's second line: the box chip, the agent, "Opus · high" and the working folder. A room
 * says "Agent room" when no model is reported, but still identifies its owning box. On the desktop
 * row each field is a fit item (`data-header-item`): `hidden` lists the fields that have left, and
 * `tail` the last one, which ends in an ellipsis when cut.
 */
export function ChatHeaderMeta({
    boxName,
    missionChip,
    agent,
    model,
    modelLabel,
    effort,
    workdir,
    room = false,
    busy = false,
    hidden,
    tail,
}: {
    boxName?: string;
    missionChip?: React.ReactNode;
    /** The agent is working: the dot before the box name blinks (a phone's busy mark). */
    busy?: boolean;
    /** "Claude" or "Codex"; the desktop row only. */
    agent?: string;
    model?: string;
    modelLabel?: string;
    effort?: string | null;
    workdir?: string;
    room?: boolean;
    hidden?: ReadonlySet<string>;
    tail?: string;
}): React.ReactElement {
    const fit = (key: string): { "data-header-item"?: string; "data-header-tail"?: string; hidden?: boolean } =>
        hidden
            ? { "data-header-item": key, "data-header-tail": tail === key ? "" : undefined, hidden: hidden.has(key) }
            : {};
    const modelText = modelLabel ?? (model ? modelEffortLine(model, effort) : room ? "Agent room" : undefined);
    return (
        <>
            {(boxName || busy) && (
                <span
                    className="mn_ChatMeta_box"
                    data-box={boxName ? boxSlot(boxName) : undefined}
                    title={boxName}
                    {...fit("box")}
                >
                    <span className={`mn_ChatMeta_dot${busy ? " mn_ChatMeta_dot_busy" : ""}`} aria-hidden="true" />
                    {busy && <span className="mj_SrOnly">Working</span>}
                    {boxName && <span className="mn_ChatMeta_boxName">{boxName}</span>}
                </span>
            )}
            {missionChip}
            {agent && hidden && !room && (
                <span className="mn_ChatMeta_part mn_ChatMeta_agent" title={agent} {...fit("agent")}>
                    {agent}
                </span>
            )}
            {modelText && (
                <span
                    className={`mn_ChatMeta_part mn_ChatMeta_model${modelLabel ? " mn_ChatMeta_modelLabel" : ""}`}
                    title={modelText}
                    {...fit("model")}
                >
                    {modelText}
                </span>
            )}
            {workdir && (
                <span className="mn_ChatMeta_part mn_ChatMeta_path" title={workdir} {...fit("folder")}>
                    {workdir}
                </span>
            )}
        </>
    );
}

/**
 * A usage meter's word in the header: "Context", "Week", "Fable", "Session"; null keeps the
 * current short tag in the grid and the server label in the details.
 */
export function usageWord(meter: { id?: string | null; label: string }): string | null {
    switch (meter.id) {
        case "context":
            return "Context";
        case "week_all":
            return "Week";
        case "week_fable":
            return "Fable";
        case "session":
            return "Session";
        case "host_cpu":
            return "CPU";
        case "host_ram":
            return "RAM";
        default: {
            if (meter.id?.startsWith("week_fable_")) return "Fable";
            if (meter.id?.startsWith("codex:") && /· Weekly$/.test(meter.label)) return "Weekly";
            if (!meter.id) {
                if (/^week(?: \(all models\))?$/i.test(meter.label)) return "Week";
                if (/^(?:fable|week \(fable\))$/i.test(meter.label)) return "Fable";
            }
            const model = meter.id?.match(/^week_(.+)$/)?.[1];
            return model ? model.charAt(0).toUpperCase() + model.slice(1) : null;
        }
    }
}

/** The Usage details button's gauge. */
export function GaugeGlyph(): React.ReactElement {
    return <PrototypeIcon name="gauge" />;
}

export function UsageGlyph(): React.ReactElement {
    return <RingIcon />;
}

/** The header's Tasks, Files, Compact and ⋯ drawings, at the design's 1.5 stroke. */
export function TasksGlyph(): React.ReactElement {
    return <PrototypeIcon name="tasks" />;
}

export function FilesGlyph(): React.ReactElement {
    return <PrototypeIcon name="image" />;
}

/** The mission chip's glyph: three stacked layers. */
export function MissionGlyph(): React.ReactElement {
    return <PrototypeIcon name="projects" className="mj_MissionChip_flag" />;
}

export function CompactGlyph(): React.ReactElement {
    return <PrototypeIcon name="compress" />;
}

export function MoreGlyph(): React.ReactElement {
    return <PrototypeIcon name="more" />;
}

export function RoomsGlyph(): React.ReactElement {
    return <PrototypeIcon name="agentRoom" />;
}

export function PeopleGlyph(): React.ReactElement {
    return <PrototypeIcon name="users" />;
}

/** Opens Find in chat. */
export function HeaderSearchButton({ onClick }: { onClick: () => void }): React.ReactElement {
    return (
        <button
            type="button"
            className="mj_IconButton mn_HeaderSearch"
            aria-label="Search in chat"
            title="Search in chat"
            onClick={onClick}
        >
            <SearchIcon />
        </button>
    );
}

export { MicGlyph, SendGlyph } from "../composer-glyphs";

/** Stop: a rounded square. */
export function StopGlyph(): React.ReactElement {
    // The floating stop control draws a filled square (prototype r15a stopBtn), not the
    // outlined "stop" from the icon sheet.
    return (
        <>
            <svg className="mn_StopRing" viewBox="0 0 36 36" aria-hidden="true">
                <circle className="mn_StopRing_track" cx="18" cy="18" r="17" />
                <g className="mn_StopRing_arc">
                    <circle cx="18" cy="18" r="17" pathLength="4" strokeDasharray="1 3" strokeDashoffset="1.5" />
                    <circle
                        cx="18"
                        cy="18"
                        r="17"
                        pathLength="4"
                        strokeDasharray="1 3"
                        strokeDashoffset="0.5"
                        opacity="0.45"
                    />
                </g>
            </svg>
            <Icon className="mn_StopGlyph" strokeWidth="1.5" aria-hidden="true">
                <rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor" />
            </Icon>
        </>
    );
}

/** Local room messages carry the box name in the sender, not the room owner's device ID. */
function senderBoxAvatar(
    state: ClientState,
    event: JournalEvent | undefined,
    streamConversationId: string | undefined,
    roomWithPerson: boolean,
): string | null | undefined {
    if (!state.boxAvatars || (event && event.sender !== "agent" && !event.sender.startsWith("agent:"))) return;
    const convoId = event?.convo_id ?? streamConversationId;
    const conversation = state.conversations.find((row) => row.id === convoId);
    if (!roomWithPerson && conversation && !isRoomConversation(conversation) && conversation.agent_device_id != null) {
        return state.boxAvatars[conversation.agent_device_id];
    }

    // Streaming room frames carry no box identity. Render the existing stream initial.
    if (!event) return;
    const name = event.sender.slice("agent:".length);
    if (!name) return;
    const match = (agent: ClientState["agents"][number]): boolean => agent.name === name;
    const box = state.agents.find(match) ?? state.agentDevices?.find(match);
    return box && state.boxAvatars[box.device_id];
}

/** The 22px avatar beside an agent's message. */
export function SenderInitial({
    client,
    name,
    event,
    streamConversationId,
    roomWithPerson = false,
    coordinator = false,
}: {
    client: MatronJournalClient;
    name: string;
    event?: JournalEvent;
    streamConversationId?: string;
    roomWithPerson?: boolean;
    coordinator?: boolean;
}): React.ReactElement {
    const boxAvatar = useSyncExternalStore(client.subscribe, () =>
        coordinator ? undefined : senderBoxAvatar(client.getSnapshot(), event, streamConversationId, roomWithPerson),
    );
    return (
        <span className={`mn_SenderInitial${coordinator ? " mn_CoordinatorAvatar" : ""}`} aria-hidden="true">
            {coordinator ? (
                <CoordinatorAvatar client={client} fallback={CoordinatorIcon} />
            ) : (
                <Avatar client={client} mediaId={boxAvatar} fallback={boxInitial(name)} />
            )}
        </span>
    );
}

/** A conversation's own model, for work and streams before its agent's first message. */
function sessionAgentName(state: ClientState, conversation: Conversation | undefined): string | undefined {
    return conversation && conversation.id === state.selectedConversationId && !isRoomConversation(conversation)
        ? chatHeaderModel(state.sessionStatus, workerKind(conversation) === "codex")
        : undefined;
}

/** The streaming reply's name: that of the agent's last message, or the session's model before it. */
export function streamName(state: ClientState): string {
    const conversation = state.conversations.find((row) => row.id === state.selectedConversationId);
    return streamAgentName(state.events, sessionAgentName(state, conversation));
}

/** The names of one snapshot's events, so that a header reads them again only when they change. */
const authors = new WeakMap<readonly JournalEvent[], Map<string, string>>();

/** "Opus 5.6", and on a second line the box in a room of the user's own agents, where two agents
 * can run the same model. */
function eventAuthor(state: ClientState, event: JournalEvent, roomWithPerson: boolean): string {
    let names = authors.get(state.events);
    if (!names) authors.set(state.events, (names = new Map()));
    const conversation = state.conversations.find((row) => row.id === event.convo_id);
    const session = sessionAgentName(state, conversation);
    const key = `${event.convo_id}:${event.seq}:${session}`;
    let name = names.get(key);
    if (name === undefined) names.set(key, (name = eventAgentName(event, state.events, session)));
    const box = displaySender(event.sender);
    const ownRoom = !roomWithPerson && conversation && isRoomConversation(conversation);
    return ownRoom && name !== box && event.sender.startsWith("agent:") ? `${name}\n${box}` : name;
}

/** Who wrote a message: the avatar and the name, and what tells two agents in a room apart. */
export function MessageAuthor({
    client,
    event,
    label,
    coordinator,
    roomWithPerson,
}: {
    client: MatronJournalClient;
    event: JournalEvent;
    /** The name in a room with another person. */
    label: RoomSenderLabel | null;
    coordinator: boolean;
    roomWithPerson: boolean;
}): React.ReactElement {
    const author = useSyncExternalStore(client.subscribe, () =>
        coordinator ? "Coordinator" : (label?.name ?? eventAuthor(client.getSnapshot(), event, roomWithPerson)),
    );
    const [name, box] = author.split("\n");
    const detail = coordinator ? undefined : label?.detail;
    return (
        <>
            {label?.side !== "system" && (
                <SenderInitial
                    client={client}
                    name={name}
                    coordinator={coordinator}
                    event={event}
                    roomWithPerson={roomWithPerson}
                />
            )}
            <span className="mj_SenderName_displayName">{name}</span>
            {box && <span className="mj_SenderName_detail mn_SenderName_box">{box}</span>}
            {detail && <span className="mj_SenderName_detail">{detail}</span>}
        </>
    );
}

/** Render the folded actions so the overflow can place them in their menu groups. */
function foldedHeaderRows({
    onFiles,
    onRooms,
    onCompact,
    onUsage,
    onTasks,
    tasksCount,
    mission,
    phone,
    roomCount,
}: {
    onFiles?: () => void;
    onRooms?: (event: React.MouseEvent) => void;
    onCompact?: () => void;
    onUsage?: (event: React.MouseEvent) => void;
    onTasks?: () => void;
    tasksCount?: number;
    mission?: { label: string; open: () => void };
    phone: boolean;
    roomCount: number;
}) {
    const files = onFiles && (
        <button
            className="mj_ConversationMenu_item"
            type="button"
            role="menuitem"
            aria-haspopup="dialog"
            onClick={onFiles}
        >
            <MediaBrowserIcon />
            {phone ? "Media" : "Media, files & links"}
        </button>
    );
    const compact = onCompact && (
        <button className="mj_ConversationMenu_item" type="button" role="menuitem" onClick={onCompact}>
            <CompressIcon />
            Compact context
        </button>
    );
    const usage = onUsage && (
        <button
            className="mj_ConversationMenu_item"
            type="button"
            role="menuitem"
            aria-haspopup="dialog"
            onPointerDown={trackOpeningPointer}
            onPointerCancel={trackOpeningPointer}
            onClick={onUsage}
        >
            {phone ? <UsageGlyph /> : <GaugeGlyph />}
            Session status
        </button>
    );
    const rooms = onRooms && (
        <button
            className="mj_ConversationMenu_item"
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            onPointerDown={trackOpeningPointer}
            onPointerCancel={trackOpeningPointer}
            onClick={onRooms}
        >
            <RoomsGlyph />
            Rooms · {roomCount}
        </button>
    );
    const tasks = onTasks && (
        <button className="mj_ConversationMenu_item mn_HeaderTasksItem" type="button" role="menuitem" onClick={onTasks}>
            <TasksGlyph />
            <span>Tasks and decisions</span>
            <NeedsYouBadge count={tasksCount ?? 0} />
        </button>
    );
    const missionRow = mission && (
        <button className="mj_ConversationMenu_item" type="button" role="menuitem" onClick={mission.open}>
            <MissionGlyph />
            {mission.label}
        </button>
    );
    return { files, usage, tasks, mission: missionRow, rooms, compact };
}

// All mounted live chat captions and step cards share one clock. No wakeups while the
// document is hidden or nothing needs elapsed time; resume from wall time, not tick count.
const listeners = new Set<(now: number) => void>();
let timer: number | undefined;

function tick(): void {
    const now = Date.now();
    for (const listener of listeners) listener(now);
}

function stop(): void {
    if (timer !== undefined) window.clearInterval(timer);
    timer = undefined;
}

function reconcile(): void {
    if (document.hidden || !listeners.size) {
        stop();
    } else {
        tick();
        timer ??= window.setInterval(tick, 1000);
    }
}

export function useActivityNow(active = true): number {
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        if (!active) return;
        listeners.add(setNow);
        if (listeners.size === 1) document.addEventListener("visibilitychange", reconcile);
        reconcile();
        return () => {
            listeners.delete(setNow);
            if (!listeners.size) {
                stop();
                document.removeEventListener("visibilitychange", reconcile);
            }
        };
    }, [active]);
    return now;
}

/**
 * The activity pill's text: the current action and seconds since it began.
 * Use the first-seen live-step stamp when supplied; otherwise start when the verb appears.
 */
export function ActivityText({ text, since }: { text: string; since?: number }): React.ReactElement {
    const shown = useMemo(() => Date.now(), [text, since]);
    const now = useActivityNow();
    const seconds = Math.max(0, Math.floor((now - (since ?? shown)) / 1000));
    return (
        <span className="mn_ActivityText" aria-live="off">
            <span>{text.replace(/…$/, "")}</span>{" "}
            <span className="mn_ActivityElapsed">· {activityElapsed(seconds)}</span>
        </span>
    );
}

/** "12 s" under a minute, as the prototype draws it, then whole minutes: "3 min". */
export function activityElapsed(seconds: number): string {
    return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min`;
}

type UsageMeter = NonNullable<SessionStatus["limits"]>[number];

function UsageDetailRow({
    meter,
    now,
    onCompact,
    agent,
}: {
    agent?: string;
    meter: UsageMeter;
    now: number;
    onCompact?: () => void;
}): React.ReactElement {
    const norm = normalizePercent(meter.percent);
    const level = norm === null ? "unknown" : usageLevel(norm);
    const stale = isSampleStale(meter.sampled_at_ms, now);
    const reset = resetDisplay(meter.resets_at, meter.resets, now, meter.resets_at_ms);
    const detail = [
        meter.used != null && meter.limit != null
            ? `${compactTokens(meter.used)}/${compactTokens(meter.limit)}`
            : undefined,
        reset ? `resets ${reset}` : undefined,
    ]
        .filter(Boolean)
        .join(" · ");
    const word = agent === "Codex" ? meter.label.replace(/^Codex · /, "") : (usageWord(meter) ?? meter.label);
    const label = agent ? `${agent} ${word}` : word;
    const percent = norm === null ? "unknown" : `${Math.round(norm)}%`;
    const value = stale ? `last sampled ${formatSampleAge(sampleAgeMs(meter.sampled_at_ms, now) ?? 0)}` : percent;
    return (
        <div className={`mn_UsageDetail${stale ? " mn_UsageDetail_stale" : ""}`}>
            <div className="mn_UsageDetail_head">
                <b>
                    {meter.id === "context" && norm !== null && <UsageRing percent={norm} />}
                    {label}
                </b>
                <span className="mn_UsageDetail_value" title={resetTitle(meter.resets_at, meter.resets_at_ms)}>
                    {detail && !stale ? `${value} \u00b7 ${detail}` : value}
                </span>
                {onCompact && meter.id === "context" && (
                    <button type="button" className="mn_UsageDetail_compact" onClick={onCompact}>
                        <CompactIcon aria-hidden />
                        Compact
                    </button>
                )}
            </div>
            <div
                className="mn_UsageDetail_track"
                role="progressbar"
                aria-label={label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={norm ?? undefined}
            >
                <i className={`mn_UsageDetail_fill mn_UsageDetail_fill_${level}`} style={{ width: `${norm ?? 0}%` }} />
            </div>
        </div>
    );
}

/** Meters shown in the usage details, including the box's account quotas and host vitals. */
export function usagePanelMeters({
    boxStatus,
    boxStatuses,
    boxId = -1,
    agentKind,
    meters,
    now,
}: {
    boxStatus?: BoxStatus;
    boxStatuses?: Record<number, BoxStatus>;
    boxId?: number;
    agentKind?: string | null;
    meters: UsageMeter[];
    now: number;
}): { limits: { meter: UsageMeter; agent: string }[]; vitals: UsageMeter[] } {
    // The box report carries both providers' quotas. Keep session context/vitals and
    // fall back to session limits when the box has not reported that line.
    const ownAgent = agentKind === "codex" ? "Codex" : "Claude";
    const weekly = new Map(
        weeklyForBox(boxId, { ...boxStatuses, [boxId]: boxStatus }, now).map(({ line }) => [line.id, line]),
    );
    const boxLines = (boxStatus?.limits?.lines ?? []).flatMap((line) => {
        if (!isWeekLine(line)) return [line];
        const selected = weekly.get(line.id);
        weekly.delete(line.id);
        return selected ? [selected] : [];
    });
    boxLines.push(...weekly.values());
    const quotas = boxLines.map((meter) => ({
        meter,
        agent: meter.id.startsWith("codex:") ? "Codex" : "Claude",
    }));
    const isHost = (meter: UsageMeter): boolean => meter.id === "host_cpu" || meter.id === "host_ram";
    const limits = meters
        .filter(
            (meter) =>
                meter.label.trim() &&
                !isHost(meter) &&
                (!isWeekLine(meter) || !((meter.resets_at_ms ?? new Date(meter.resets_at ?? "").getTime()) <= now)),
        )
        .map((meter) => ({
            meter,
            agent: meter.id === "context" ? "" : meter.id?.startsWith("codex:") ? "Codex" : ownAgent,
        }))
        .filter(({ meter, agent }) => !quotas.some((line) => line.agent === agent && line.meter.id === meter.id))
        .concat(quotas.filter(({ meter }) => meter.label.trim()));
    return { limits, vitals: meters.filter(isHost) };
}

/**
 * The usage details: a popover under the gauge button on a wide pane, a bottom sheet on a phone.
 * Context first (with Compact), then each limit with its reset, then the box's CPU and RAM.
 */
export function UsagePanel({
    meters,
    boxName,
    now,
    onCompact,
    onClose,
    account,
    before,
    boxStatus,
    boxStatuses,
    boxId = -1,
    agentKind,
    footer,
}: {
    /** Model and effort below the meters, with the working folder when available. */
    footer?: { model?: string; workdir?: string; title: string };
    boxStatus?: BoxStatus;
    boxStatuses?: Record<number, BoxStatus>;
    boxId?: number;
    agentKind?: string | null;
    meters: UsageMeter[];
    boxName?: string;
    now: number;
    onCompact?: () => void;
    onClose?: () => void;
    account?: string;
    before?: React.ReactNode;
}): React.ReactElement {
    const { limits, vitals } = usagePanelMeters({ boxStatus, boxStatuses, boxId, agentKind, meters, now });
    // Context, then the session and the week, then the per-model weeks.
    const lead = ["context", "session", "week_all"];
    const rank = (meter: UsageMeter): number => {
        const at = lead.indexOf(meter.id ?? "");
        return at < 0 ? lead.length : at;
    };
    limits.sort((a, b) => rank(a.meter) - rank(b.meter));
    // Name the agent on each meter only when the box reports both; one agent needs no prefix.
    const both = ["Claude", "Codex"].every((agent) => limits.some((line) => line.agent === agent));
    return (
        <div className="mn_UsagePanel" role="group" aria-label="Usage limits">
            <div className="mn_UsagePanel_grab" aria-hidden="true" />
            <div className="mn_UsagePanel_sheetHead">
                <b>Session status</b>
                {(account || boxName) && <span>{[account, boxName].filter(Boolean).join(" · ")}</span>}
                <button type="button" className="mn_UsagePanel_close" aria-label="Close" onClick={onClose}>
                    <CloseIcon aria-hidden />
                </button>
            </div>
            {before}
            <div className="mn_UsagePanel_body">
                {limits.map(({ meter, agent }, index) => (
                    <UsageDetailRow
                        key={`${agent}:${meter.id ?? index}`}
                        meter={meter}
                        now={now}
                        agent={both ? agent : undefined}
                        onCompact={onCompact}
                    />
                ))}
                {vitals.length > 0 && (
                    <div className="mn_UsagePanel_vitals">
                        <div className="mn_UsagePanel_vitalsTitle">Box vitals{boxName ? ` \u00b7 ${boxName}` : ""}</div>
                        {vitals.map((meter, index) => (
                            <UsageDetailRow key={meter.id ?? index} meter={meter} now={now} />
                        ))}
                    </div>
                )}
                {footer?.model && (
                    <div className="mn_UsagePanel_footer" title={footer.title}>
                        {footer.model}
                    </div>
                )}
                {footer?.workdir && (
                    <div className="mn_UsagePanel_footer" title={footer.title}>
                        {footer.workdir}
                    </div>
                )}
            </div>
        </div>
    );
}

export const JumpGlyph = (): React.ReactElement => <PrototypeIcon name="arrdn" />;
export const PlayGlyph = (): React.ReactElement => <PrototypeIcon name="play" className="mj_FileIcon" />;

function UsageRing({ percent }: { percent: number }): React.ReactElement {
    const r = 8.5,
        c = 2 * Math.PI * r;
    return (
        <svg
            className="mn_UsageRing"
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            strokeWidth="2.4"
            aria-hidden="true"
        >
            <circle cx="12" cy="12" r={r} stroke="var(--matron-line-default)" />
            <circle
                cx="12"
                cy="12"
                r={r}
                stroke="var(--matron-accent-fill)"
                strokeLinecap="round"
                strokeDasharray={`${((c * percent) / 100).toFixed(1)} ${c.toFixed(1)}`}
                transform="rotate(-90 12 12)"
            />
        </svg>
    );
}

// The Find bar's new-look glyphs (the old bar keeps its own icons).
export const findGlyphs = {
    search: (
        <Icon className="mj_FindInChat_glyph" viewBox="0.5 0.5 24 24" strokeWidth="1.5">
            <circle cx="11" cy="11" r="6" />
            <path d="M15.5 15.5L20 20" />
        </Icon>
    ),
    older: (
        <Icon viewBox="0 -0.5 24 24" strokeWidth="1.5">
            <path d="M6 14.5l6-6 6 6" />
        </Icon>
    ),
    newer: (
        <Icon viewBox="0 0.5 24 24" strokeWidth="1.5">
            <path d="M6 9.5l6 6 6-6" />
        </Icon>
    ),
    close: (
        <>
            <Icon strokeWidth="1.5">
                <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
            </Icon>
            <span className="mn_FindDone">Done</span>
        </>
    ),
};

/**
 * The new look's Session status button: a gauge that opens every meter, the box vitals and the
 * session's details, as the meters' popover does. On the desktop row it is the `gauge` fit item.
 */
export function UsageGaugeButton({
    Disclosure,
    panel,
    hidden,
}: {
    Disclosure: React.ComponentType<React.ComponentProps<typeof import("../../components").HeaderDisclosure>>;
    /** What the popover shows: every meter, as the new look's usage details. */
    panel: React.ReactNode;
    /** Set on the desktop row: whether the fit has moved it into ⋯. */
    hidden?: boolean;
}): React.ReactElement {
    const ref = useRef<HTMLSpanElement>(null);
    return (
        <span
            ref={ref}
            className="mn_UsageGauge"
            tabIndex={-1}
            data-header-item={hidden === undefined ? undefined : "gauge"}
            hidden={hidden}
        >
            <Disclosure
                className="mj_HeaderUsageDisclosure mn_UsageGauge_disclosure"
                triggerClassName="mj_IconButton mn_UsageGauge_trigger"
                panelClassName="mj_HeaderMenu mj_UsagePopover mn_UsagePopover"
                label="Session status"
                headerRef={ref}
                trigger={<GaugeGlyph />}
            >
                {panel}
            </Disclosure>
        </span>
    );
}

/** Compact from the usage details, which always target the selected chat. */
export function headerUsageCompact(client: MatronJournalClient, hasContext: boolean): (() => void) | undefined {
    return hasContext
        ? () => void client.sendMessage("/snap-compact").catch((error) => console.warn("Snap-compact failed:", error))
        : undefined;
}

/**
 * Bind the actions that have left the row to the ⋯ menu.
 */
export function narrowHeaderItems(
    client: MatronJournalClient,
    conversationId: string | undefined,
    hidden: readonly string[],
    hasCompact: boolean,
    phone: boolean,
    roomCount: number,
    actions: {
        onTasks?: () => void;
        tasksCount?: number;
        mission?: { label: string; open: () => void };
    } = {},
):
    | ((
          pick: (run: () => void) => void,
          menu: {
              openDialog: (run: () => void) => void;
              openMedia: () => void;
              openRooms: (event: React.MouseEvent) => void;
              openUsage: (event: React.MouseEvent) => void;
          },
      ) => ReturnType<typeof foldedHeaderRows>)
    | undefined {
    const moved = new Set(hidden);
    const foldRooms = moved.has("rooms") && roomCount > 0;
    const foldCompact = moved.has("compact") && hasCompact;
    const foldFiles = moved.has("media");
    const foldTasks = moved.has("tasks") && actions.onTasks;
    const foldMission = !phone && moved.has("mission") && actions.mission;
    const foldUsage = moved.has("gauge");
    if (!conversationId || !(foldRooms || foldFiles || foldCompact || foldUsage || foldTasks || foldMission))
        return undefined;
    return (pick, menu) =>
        foldedHeaderRows({
            phone,
            roomCount,
            onRooms: foldRooms ? menu.openRooms : undefined,
            onTasks: foldTasks ? () => menu.openDialog(foldTasks) : undefined,
            tasksCount: actions.tasksCount,
            mission: foldMission ? { label: foldMission.label, open: () => pick(foldMission.open) } : undefined,
            onFiles: foldFiles ? menu.openMedia : undefined,
            onCompact: foldCompact
                ? () =>
                      pick(
                          () =>
                              void client.sendMessage("/snap-compact", conversationId).catch((error) => {
                                  console.warn("Snap-compact command failed to send:", error);
                              }),
                      )
                : undefined,
            onUsage: foldUsage ? menu.openUsage : undefined,
        });
}
