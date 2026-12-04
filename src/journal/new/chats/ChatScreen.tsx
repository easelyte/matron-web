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

import { ConversationsIcon, Icon, SearchIcon } from "../../icons";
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
            {workdir && (
                <span className="mn_ChatMeta_part mn_ChatMeta_path" title={workdir}>
                    {workdir}
                </span>
            )}
        </>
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
export function SendGlyph(): React.ReactElement {
    return (
        <Icon className="mn_SendGlyph" aria-hidden="true">
            <path d="M12 19V5" />
            <path d="m5 12 7-7 7 7" />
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
