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

import React from "react";

import { CompactIcon, ConversationsIcon, Icon, MediaBrowserIcon, PulseIcon, SearchIcon } from "../../icons";
import { boxInitial, boxSlot } from "./model";
import { modelEffortLine } from "./screen-model";

/**
 * The chat's 36px avatar: the box's initial in the box colour, or the chat glyph for a room, with
 * the rotating ring while the agent runs.
 */
export function ChatAvatar({
    boxName,
    room = false,
    running = false,
}: {
    boxName?: string;
    room?: boolean;
    running?: boolean;
}): React.ReactElement {
    const slot = boxName ? boxSlot(boxName) : undefined;
    return (
        <span
            className={`mn_ChatAvatar${room ? " mn_ChatAvatar_room" : ""}${running ? " mn_RunRing" : ""}`}
            data-box={room ? undefined : slot}
            aria-hidden="true"
        >
            {room ? <ConversationsIcon /> : boxInitial(boxName)}
        </span>
    );
}

/**
 * The header's second line: the box chip, "Opus · high" and the working folder. A room says
 * "Agent room" instead.
 */
export function ChatHeaderMeta({
    boxName,
    model,
    effort,
    workdir,
    room = false,
}: {
    boxName?: string;
    model?: string;
    effort?: string | null;
    workdir?: string;
    room?: boolean;
}): React.ReactElement {
    if (room) return <span className="mn_ChatMeta_part">Agent room</span>;
    return (
        <>
            {boxName && (
                <span className="mn_ChatMeta_box" data-box={boxSlot(boxName)}>
                    <span className="mn_ChatMeta_dot" aria-hidden="true" />
                    {boxName}
                </span>
            )}
            {model && <span className="mn_ChatMeta_part">{modelEffortLine(model, effort)}</span>}
            {workdir && <FolderPath path={workdir} />}
        </>
    );
}

/**
 * The working folder in mono: the prefix truncates first, the last segment stays whole
 * ("~/wo…matron-web").
 */
function FolderPath({ path }: { path: string }): React.ReactElement {
    const { head, tail } = splitFolderPath(path);
    return (
        <span className="mn_ChatMeta_part mn_ChatMeta_path" title={path}>
            {head && <span className="mn_ChatMeta_pathHead">{head}</span>}
            <span className="mn_ChatMeta_pathTail">{tail}</span>
        </span>
    );
}

/** Splits a folder path into everything up to its last segment and that segment. */
export function splitFolderPath(path: string): { head: string; tail: string } {
    const trimmed = path.replace(/\/+$/, "");
    const cut = trimmed.lastIndexOf("/");
    if (cut < 0 || cut === trimmed.length - 1) return { head: "", tail: path };
    return { head: trimmed.slice(0, cut + 1), tail: trimmed.slice(cut + 1) };
}

/**
 * A usage meter's word in the header: "Context", "Week", "Fable", "Session"; null keeps the
 * current short tag.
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
            const model = meter.id?.match(/^week_(.+)$/)?.[1];
            return model ? model.charAt(0).toUpperCase() + model.slice(1) : null;
        }
    }
}

/** The Usage details button's gauge. */
export function GaugeGlyph(): React.ReactElement {
    return (
        <Icon strokeWidth="1.5" aria-hidden="true">
            <path d="M4.6 17a8.2 8.2 0 1 1 14.8 0" />
            <path d="M12 14.2l3.4-4" />
            <circle cx="12" cy="14.4" r="1.2" fill="currentColor" stroke="none" />
        </Icon>
    );
}

/** The header's Tasks, Files, Compact and ⋯ drawings, at the design's 1.5 stroke. */
export function TasksGlyph(): React.ReactElement {
    return (
        <Icon strokeWidth="1.5" aria-hidden="true">
            <rect x="4.5" y="4.5" width="15" height="15" rx="4" />
            <path d="M8.5 12.2l2.4 2.4 4.6-5" />
        </Icon>
    );
}

export function FilesGlyph(): React.ReactElement {
    return (
        <Icon strokeWidth="1.5" aria-hidden="true">
            <rect x="4" y="5" width="16" height="14" rx="2.5" />
            <circle cx="9" cy="10" r="1.6" />
            <path d="M4.5 17l4.5-4.5 3.5 3.5 2.5-2.5 4.5 4.5" />
        </Icon>
    );
}

/** The mission chip's glyph: three stacked layers. */
export function MissionGlyph(): React.ReactElement {
    return (
        <Icon className="mj_MissionChip_flag" strokeWidth="1.5" aria-hidden="true">
            <path d="M12 4l8 4-8 4-8-4z" />
            <path d="M4 12l8 4 8-4" />
            <path d="M4 16l8 4 8-4" />
        </Icon>
    );
}

export function CompactGlyph(): React.ReactElement {
    return (
        <Icon strokeWidth="1.5" aria-hidden="true">
            <path d="M5 9h5V4M19 9h-5V4M5 15h5v5M19 15h-5v5" />
        </Icon>
    );
}

export function MoreGlyph(): React.ReactElement {
    return (
        <Icon strokeWidth="1.5" aria-hidden="true">
            <circle cx="6" cy="12" r="1.4" fill="currentColor" stroke="none" />
            <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
            <circle cx="18" cy="12" r="1.3" fill="currentColor" stroke="none" />
        </Icon>
    );
}

/** The Rooms button's glyph: two people. */
export function RoomsGlyph(): React.ReactElement {
    return (
        <Icon strokeWidth="1.5" aria-hidden="true">
            <circle cx="9" cy="9" r="3" />
            <path d="M3.5 18a5.5 5.5 0 0 1 11 0M16 7.5a2.7 2.7 0 0 1 0 5.2M17.5 14.2a5 5 0 0 1 3 4" />
        </Icon>
    );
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

/** The arrow inside the round accent Send button. */
/* The bar's glyphs: the design's own drawings, at its 1.5 stroke. */

export function SendGlyph(): React.ReactElement {
    return (
        <Icon className="mn_SendGlyph" strokeWidth="1.5" aria-hidden="true">
            <path d="M12 19V6M6.5 11.5 12 6l5.5 5.5" />
        </Icon>
    );
}

/** Attach: a plain plus, no circle. */
export function AttachGlyph(): React.ReactElement {
    return (
        <Icon className="mn_BarGlyph" strokeWidth="1.5" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
        </Icon>
    );
}

/** Voice note: the mic capsule on its stand. */
export function MicGlyph(): React.ReactElement {
    return (
        <Icon className="mn_BarGlyph" strokeWidth="1.5" aria-hidden="true">
            <rect x="9" y="4" width="6" height="10" rx="3" />
            <path d="M6 11.5a6 6 0 0 0 12 0M12 17.5V21" />
        </Icon>
    );
}

/** Stop: a rounded square. */
export function StopGlyph(): React.ReactElement {
    return (
        <Icon className="mn_StopGlyph" strokeWidth="1.5" aria-hidden="true">
            <rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor" />
        </Icon>
    );
}

/** The 22px initial circle beside an agent's message. */
export function SenderInitial({ name }: { name: string }): React.ReactElement {
    return (
        <span className="mn_SenderInitial" aria-hidden="true">
            {boxInitial(name)}
        </span>
    );
}

/**
 * The ⋯ menu's first items when the new look's header is phone-narrow: Files, Compact and Usage,
 * with the names and actions of the buttons they stand in for. A missing handler hides its item.
 */
export function NarrowHeaderItems({
    onFiles,
    onCompact,
    onUsage,
}: {
    onFiles?: () => void;
    onCompact?: () => void;
    onUsage?: () => void;
}): React.ReactElement {
    return (
        <>
            {onFiles && (
                <button
                    className="mj_ConversationMenu_item"
                    type="button"
                    role="menuitem"
                    aria-haspopup="dialog"
                    onClick={onFiles}
                >
                    <MediaBrowserIcon aria-hidden />
                    Media, files and links
                </button>
            )}
            {onCompact && (
                <button className="mj_ConversationMenu_item" type="button" role="menuitem" onClick={onCompact}>
                    <CompactIcon aria-hidden />
                    Compact conversation
                </button>
            )}
            {onUsage && (
                <button
                    className="mj_ConversationMenu_item"
                    type="button"
                    role="menuitem"
                    aria-haspopup="dialog"
                    onClick={onUsage}
                >
                    <PulseIcon aria-hidden />
                    Usage
                </button>
            )}
            <div className="mj_OverflowSection_separator" role="separator" />
        </>
    );
}
