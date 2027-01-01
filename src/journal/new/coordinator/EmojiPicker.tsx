/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The emoji picker of the pin dialog, a chat's name and icon, and a project's look: a button that
 * opens a search field over a grid of emoji. An emoji typed or pasted into the search is offered
 * too. It loads with the first sheet that uses it.
 */

import React, { useRef, useState } from "react";

import { SearchCapsule } from "../primitives/primitives";
import { isSingleEmoji, PIN_EMOJI_GROUPS } from "./pin-emoji";
import "./emoji-picker.pcss";

const PIN_EMOJI = PIN_EMOJI_GROUPS.flatMap((group) => group.emoji);

function pinEmojiKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
    const button = event.target as HTMLButtonElement;
    const index = buttons.indexOf(button);
    if (index < 0) return;

    switch (event.key) {
        case "Enter":
            event.preventDefault();
            button.click();
            break;
        case "ArrowLeft":
        case "ArrowRight":
            event.preventDefault();
            buttons[index + (event.key === "ArrowLeft" ? -1 : 1)]?.focus();
            break;
        case "ArrowUp":
        case "ArrowDown": {
            event.preventDefault();
            const up = event.key === "ArrowUp";
            const candidates = buttons.filter((tile) =>
                up ? tile.offsetTop < button.offsetTop : tile.offsetTop > button.offsetTop,
            );
            const rowTop = (up ? candidates.at(-1) : candidates[0])?.offsetTop;
            const row = candidates.filter((tile) => tile.offsetTop === rowTop);
            // A heading can leave a short row. Stay as close to the same column as possible.
            row.reduce(
                (nearest, tile) =>
                    Math.abs(tile.offsetLeft - button.offsetLeft) < Math.abs(nearest.offsetLeft - button.offsetLeft)
                        ? tile
                        : nearest,
                row[0],
            )?.focus();
            break;
        }
    }
}

export function EmojiPicker({
    emoji,
    none,
    tile,
    children,
    onPick,
}: {
    emoji: string;
    /** The choice of no emoji: what its tile shows, and what it is called. */
    none: { face: React.ReactNode; label: string };
    /** Start closed behind a square button showing this, and close again on a pick. */
    tile?: React.ReactNode;
    /** Beside the square button. */
    children?: React.ReactNode;
    onPick: (value: string) => void;
}): React.ReactElement {
    const [open, setOpen] = useState(!tile);
    const [query, setQuery] = useState("");
    const [active, setActive] = useState("");
    const trigger = useRef<HTMLButtonElement>(null);
    const grid = useRef<HTMLDivElement>(null);
    const trimmed = query.trim();
    const needle = trimmed.toLowerCase().replaceAll("\uFE0F", "");
    const matches = trimmed
        ? PIN_EMOJI.filter(([glyph, name]) => needle && (glyph.replaceAll("\uFE0F", "") + " " + name).includes(needle))
        : [];
    if (isSingleEmoji(trimmed) && !matches.some(([glyph]) => glyph.replaceAll("\uFE0F", "") === needle)) {
        matches.unshift([trimmed, trimmed]);
    }
    const groups = trimmed
        ? [{ label: "", emoji: matches }]
        : PIN_EMOJI_GROUPS.map((group, index) =>
              index === 0 ? { ...group, emoji: [["", none.label] as const, ...group.emoji] } : group,
          );
    const tabStop = groups.some((group) => group.emoji.some(([glyph]) => glyph === active))
        ? active
        : groups[0].emoji[0]?.[0];
    const search = open && (
        <div
            className="mn_PinPicker_search"
            onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
                if (event.key !== "ArrowDown") return;
                const first = grid.current?.querySelector("button");
                if (!first) return;
                event.preventDefault();
                first.focus();
            }}
        >
            <SearchCapsule
                label="Search emoji"
                placeholder="Search"
                value={query}
                onChange={(value) => {
                    setQuery(value);
                    setActive("");
                    if (grid.current) grid.current.scrollTop = 0;
                }}
            />
        </div>
    );
    const close = (): void => {
        setOpen(false);
        trigger.current?.focus();
    };
    return (
        <div
            className="mn_PinPicker"
            data-escape-local={open ? "" : undefined}
            onKeyDownCapture={(event) => {
                if (event.key === "Escape" && open) {
                    event.preventDefault();
                    event.stopPropagation();
                    close();
                }
            }}
        >
            <div className="mn_PinPicker_tools">
                <button
                    ref={trigger}
                    type="button"
                    className={tile ? "mn_EmojiTile" : undefined}
                    aria-label={tile ? (emoji ? `Emoji ${emoji}` : "Choose an emoji") : undefined}
                    aria-expanded={open}
                    onClick={() => setOpen(!open)}
                >
                    {tile ?? "Emoji"}
                </button>
                {tile ? children : search}
            </div>
            {tile && search}
            {open && (
                <div
                    className="mn_PinPicker_grid"
                    ref={grid}
                    role="group"
                    aria-label="Emoji picker"
                    onKeyDown={pinEmojiKeyDown}
                >
                    {groups.map((group) => (
                        <React.Fragment key={group.label}>
                            {group.label && <h3 className="mn_PinPicker_heading">{group.label}</h3>}
                            {group.emoji.map(([glyph, name]) => (
                                <button
                                    key={glyph}
                                    type="button"
                                    aria-label={name}
                                    title={name}
                                    aria-pressed={emoji === glyph}
                                    tabIndex={glyph === tabStop ? 0 : -1}
                                    onFocus={() => setActive(glyph)}
                                    onClick={() => {
                                        onPick(glyph);
                                        if (tile) close();
                                    }}
                                >
                                    {glyph || none.face}
                                </button>
                            ))}
                        </React.Fragment>
                    ))}
                    {trimmed && matches.length === 0 && (
                        <p className="mn_PinPicker_none" role="status">
                            Nothing matches “{trimmed}”.
                        </p>
                    )}
                </div>
            )}
            {!tile && !open && emoji && (
                <button type="button" onClick={() => onPick("")}>
                    {none.label}
                </button>
            )}
        </div>
    );
}
