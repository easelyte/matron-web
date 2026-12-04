/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Pinned chats on the new frame's rail (design shell spec SH-2, SH-3). Up to 4 show as avatar
 * tiles under the Coordinator; with more, the first 3 show and a "+N" tile opens a popover with
 * the rest. The rail always fits the window: when it would overflow, pins fold into "+N" one
 * at a time, last first, and come back when there is room, so a taller window never shows
 * fewer pins. Labels stay at every height; the rail scrolls only when it still does not fit
 * with every pin folded. A chat that is open and pinned gets an accent ring on its avatar;
 * the current tile stays Chats.
 */

import React, { useLayoutEffect, useRef, useState } from "react";

export interface RailPin {
    id: string;
    label: string;
    /** A short token, or "" to draw the label's first letter. */
    emoji: string;
    unread: number;
}

/** How many pins show when room allows, before any fold for height (SH-3). */
export function pinsShownByCount(total: number): number {
    return total > 4 ? 3 : total;
}

/**
 * How many pins show in `slots` free tile slots (each slot one tile tall): the count rule first,
 * then one less at a time until the pins plus a "+N" tile fit.
 */
export function pinsShown(total: number, slots: number): number {
    let shown = pinsShownByCount(total);
    while (shown > 0 && shown + (shown < total ? 1 : 0) > slots) shown -= 1;
    return shown;
}

function Avatar({ pin }: { pin: RailPin }): React.ReactElement {
    const glyph = pin.emoji || pin.label.trim().charAt(0).toUpperCase() || "·";
    return (
        <span className="mn_RailPin_avatar" aria-hidden="true">
            {glyph}
            {pin.unread > 0 && (
                <span className="mn_ShellBadge mn_ShellBadge_unread">{pin.unread > 99 ? "99+" : pin.unread}</span>
            )}
        </span>
    );
}

function pinName(pin: RailPin): string {
    return pin.unread > 0 ? `${pin.label}, ${pin.unread} unread` : pin.label;
}

export function RailPins({
    pins,
    openId,
    onOpen,
}: {
    pins: RailPin[];
    /** The chat on screen, if any: its pin gets the ring. */
    openId: string | undefined;
    onOpen: (id: string) => void;
}): React.ReactElement | null {
    const host = useRef<HTMLDivElement>(null);
    const [slots, setSlots] = useState(Number.POSITIVE_INFINITY);
    // The popover is fixed to the window beside "+N": the rail scrolls, so it would clip it.
    const [popover, setPopover] = useState<{ top: number; left: number } | null>(null);
    const moreButton = useRef<HTMLButtonElement>(null);

    // The free room is the rail's height less everything else on it (the pins' own block is
    // measured out), in whole tiles.
    useLayoutEffect(() => {
        const node = host.current;
        const rail = node?.parentElement;
        if (!node || !rail || typeof ResizeObserver === "undefined") return undefined;
        const measure = (): void => {
            const tile = Number.parseFloat(getComputedStyle(node).getPropertyValue("--mn-pin-tile")) || 52;
            let others = 0;
            for (const child of rail.children) {
                // The spacer only takes what is left over, so it is free room too.
                if (child === node || child.classList.contains("mj_NavRail_spacer")) continue;
                others += (child as HTMLElement).offsetHeight;
            }
            const style = getComputedStyle(rail);
            const padding = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
            const free = rail.clientHeight - padding - others;
            setSlots(Math.max(0, Math.floor(free / tile)));
        };
        const observer = new ResizeObserver(measure);
        observer.observe(rail);
        measure();
        return () => observer.disconnect();
    }, [pins.length]);

    useLayoutEffect(() => {
        if (!popover) return undefined;
        const onKey = (event: KeyboardEvent): void => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            setPopover(null);
            moreButton.current?.focus();
        };
        // A click anywhere else closes it, as a menu does.
        const onPointer = (event: PointerEvent): void => {
            if (host.current?.contains(event.target as Node)) return;
            setPopover(null);
        };
        host.current?.querySelector<HTMLElement>(".mn_RailPins_row")?.focus();
        document.addEventListener("keydown", onKey);
        document.addEventListener("pointerdown", onPointer);
        return () => {
            document.removeEventListener("keydown", onKey);
            document.removeEventListener("pointerdown", onPointer);
        };
    }, [popover]);

    if (pins.length === 0) return null;
    const shown = pinsShown(pins.length, slots);
    const folded = pins.slice(shown);

    const open = (id: string): void => {
        setPopover(null);
        onOpen(id);
    };

    return (
        <div ref={host} className="mn_RailPins" data-testid="rail-pins">
            {pins.slice(0, shown).map((pin) => (
                <button
                    key={pin.id}
                    type="button"
                    className="mj_NavRail_entry mn_RailPin"
                    data-pin={pin.id}
                    data-open={pin.id === openId ? "true" : undefined}
                    aria-label={pinName(pin)}
                    title={pin.label}
                    onClick={() => open(pin.id)}
                >
                    <Avatar pin={pin} />
                    <span className="mj_NavRail_label" aria-hidden="true">
                        {pin.label}
                    </span>
                </button>
            ))}
            {folded.length > 0 && (
                <span className="mn_RailPins_moreHost">
                    <button
                        ref={moreButton}
                        type="button"
                        className="mj_NavRail_entry mn_RailPin mn_RailPins_more"
                        aria-label={`${folded.length} more pinned`}
                        aria-haspopup="menu"
                        aria-expanded={popover !== null}
                        onClick={(event) => {
                            const box = event.currentTarget.getBoundingClientRect();
                            setPopover((value) => (value ? null : { top: box.top, left: box.right }));
                        }}
                    >
                        <span className="mn_RailPin_avatar" aria-hidden="true">
                            +{folded.length}
                        </span>
                        <span className="mj_NavRail_label" aria-hidden="true">
                            More
                        </span>
                    </button>
                    {popover && (
                        <div
                            className="mn_RailPins_popover"
                            role="menu"
                            aria-label="More pinned"
                            style={{ top: popover.top, left: popover.left }}
                        >
                            {folded.map((pin) => (
                                <button
                                    key={pin.id}
                                    type="button"
                                    role="menuitem"
                                    className="mn_RailPins_row"
                                    data-pin={pin.id}
                                    aria-label={pinName(pin)}
                                    onClick={() => open(pin.id)}
                                >
                                    <Avatar pin={pin} />
                                    <span className="mn_RailPins_rowLabel">{pin.label}</span>
                                </button>
                            ))}
                        </div>
                    )}
                </span>
            )}
        </div>
    );
}
