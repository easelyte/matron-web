/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Pinned chats on the new frame's rail (design shell spec SH-2, SH-3). Every pin shows as an
 * avatar tile under the Coordinator, as the design prototype draws them, while the window has
 * room. The rail always fits the window: when it would overflow, pins fold into a "+N" tile one
 * at a time, last first, and come back when there is room, so a taller window never shows fewer
 * pins; "+N" opens a popover with the folded ones. Labels stay at every height; the rail scrolls
 * only when it still does not fit with every pin folded. A chat that is open and pinned gets an
 * accent ring on its avatar; the current tile stays Chats. A pin whose agent is working carries
 * the running ring, and its avatar the chat's counts: needs you top left, unread top right.
 */

import React, { useLayoutEffect, useMemo, useRef, useState } from "react";

import { CloseIcon, FileEditIcon, SwapIcon } from "../../icons";
import { PopoverMenu } from "../primitives/primitives";
import type { ClientState, Conversation, ConvoPin } from "../../types";

export interface RailPin {
    id: string;
    label: string;
    /** A short token, or "" to draw the label's first letter. */
    emoji: string;
    unread: number;
    /** Open items in the chat waiting on the user. */
    needsYou: number;
    /** The chat's agent is working. */
    running: boolean;
    unavailable?: boolean;
}

/**
 * How many pins show in `slots` free tile slots (each slot one tile tall): all of them, then one
 * less at a time until the pins plus a "+N" tile fit.
 */
export function pinsShown(total: number, slots: number): number {
    let shown = total;
    while (shown > 0 && shown + (shown < total ? 1 : 0) > slots) shown -= 1;
    return shown;
}

const count = (n: number): string => (n > 99 ? "99+" : String(n));

function Avatar({ pin }: { pin: RailPin }): React.ReactElement {
    const glyph = pin.emoji || pin.label.trim().charAt(0).toUpperCase() || "·";
    return (
        <span
            className={`mn_RailPin_avatar${pin.running ? " mn_RailPin_running" : ""}${pin.emoji ? " em" : ""}`}
            aria-hidden="true"
        >
            {glyph}
            {pin.needsYou > 0 && (
                <span className="mn_ShellBadge mn_ShellBadge_needs-you mn_RailPin_needs">{count(pin.needsYou)}</span>
            )}
            {pin.unread > 0 && <span className="mn_ShellBadge mn_ShellBadge_unread">{count(pin.unread)}</span>}
        </span>
    );
}

function pinName(pin: RailPin): string {
    const counts = [
        pin.needsYou > 0 ? `${pin.needsYou} need${pin.needsYou === 1 ? "s" : ""} you` : "",
        pin.unread > 0 ? `${pin.unread} unread` : "",
        pin.running ? "working" : "",
    ].filter(Boolean);
    return [pin.label, ...(pin.unavailable ? ["conversation unavailable"] : []), ...counts].join(", ");
}

/** The gap kept between the "+N" popover and the window's top and bottom edges (--matron-space-4). */
const POPOVER_EDGE = 8;

export function RailPins({
    pins,
    openId,
    onOpen,
    onPinAction,
    journalPins,
}: {
    onPinAction?: (id: string, action: "edit" | "move" | "remove") => void;
    journalPins?: boolean;
    pins: RailPin[];
    /** The chat on screen, if any: its pin gets the ring (the "+N" tile when it is folded). */
    openId: string | undefined;
    onOpen: (id: string) => void;
}): React.ReactElement | null {
    const [pinMenu, setPinMenu] = useState<{ pin: RailPin; at: { x: number; y: number }; opener: HTMLElement }>();
    const openPinMenu = (pin: RailPin, event: React.MouseEvent<HTMLButtonElement>): void => {
        if (!onPinAction) return;
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        setPopover(null);
        setPinMenu({
            pin,
            at: { x: event.clientX || rect.right, y: event.clientY || rect.top },
            opener: event.currentTarget,
        });
    };
    const host = useRef<HTMLDivElement>(null);
    const [slots, setSlots] = useState(Number.POSITIVE_INFINITY);
    // The popover is fixed to the window beside "+N": the rail scrolls, so it would clip it.
    const [popover, setPopover] = useState<{ top: number; left: number } | null>(null);
    const moreButton = useRef<HTMLButtonElement>(null);
    const moreHost = useRef<HTMLSpanElement>(null);
    const menu = useRef<HTMLDivElement>(null);

    // The free room is the rail's height less everything else on it (the pins' own block is
    // measured out), in whole tiles. It changes with the rail and with any other tile on it (the
    // Coordinator row appearing, a badge wrapping a label), so each of those is observed too, and
    // re-observed when the rail's children change.
    const hasPins = pins.length > 0;
    useLayoutEffect(() => {
        const node = host.current;
        const rail = node?.parentElement;
        if (!node || !rail || typeof ResizeObserver === "undefined") return undefined;
        // The spacer only takes what is left over, so it is free room too.
        const counted = (child: Element): boolean => child !== node && !child.classList.contains("mj_NavRail_spacer");
        // A child's height with the room around it (the tiles are set apart by margins).
        const outer = (child: Element): number => {
            const style = getComputedStyle(child);
            return (
                (child as HTMLElement).offsetHeight +
                (Number.parseFloat(style.marginTop) || 0) +
                (Number.parseFloat(style.marginBottom) || 0)
            );
        };
        const measure = (): void => {
            // One pin's share of the rail: its tile and the gap to the next (the first has no gap).
            const own = getComputedStyle(node);
            const gap = Number.parseFloat(own.getPropertyValue("--mn-pin-gap")) || 0;
            const tile = (Number.parseFloat(own.getPropertyValue("--mn-pin-tile")) || 64) + gap;
            let others = 0;
            for (const child of rail.children) {
                if (counted(child)) others += outer(child);
            }
            const style = getComputedStyle(rail);
            const padding = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
            // The pins' own block may carry more than its tiles (the hairlines around them).
            let tiles = 0;
            for (const child of node.children) tiles += outer(child);
            const free = rail.clientHeight - padding - others - (outer(node) - tiles);
            setSlots(Math.max(0, Math.floor((free + gap) / tile)));
        };
        const resizes = new ResizeObserver(measure);
        const observeAll = (): void => {
            resizes.disconnect();
            resizes.observe(rail);
            for (const child of rail.children) if (counted(child)) resizes.observe(child);
        };
        const children =
            typeof MutationObserver === "undefined"
                ? undefined
                : new MutationObserver(() => {
                      observeAll();
                      measure();
                  });
        children?.observe(rail, { childList: true });
        observeAll();
        measure();
        return () => {
            children?.disconnect();
            resizes.disconnect();
        };
    }, [hasPins]);

    const shown = pinsShown(pins.length, slots);
    const folded = pins.slice(shown);

    // Nothing folded any more (the window grew, pins went): the menu has nothing to list.
    useLayoutEffect(() => {
        if (folded.length === 0) setPopover(null);
    }, [folded.length]);

    // Going somewhere else, from anywhere, closes the menu.
    useLayoutEffect(() => setPopover(null), [openId]);

    // Keep the menu inside the window: it is placed at "+N"'s top, then moved up as far as its
    // height needs (the stylesheet caps that height and lets it scroll).
    useLayoutEffect(() => {
        if (!popover || !menu.current) return;
        const height = menu.current.getBoundingClientRect().height;
        const top = Math.max(POPOVER_EDGE, Math.min(popover.top, window.innerHeight - POPOVER_EDGE - height));
        if (top !== popover.top) setPopover({ ...popover, top });
    }, [popover]);

    const isOpen = popover !== null;
    useLayoutEffect(() => {
        if (!isOpen) return undefined;
        const close = (): void => setPopover(null);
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
        // Focus moving out (Tab, or a click on something focusable elsewhere) closes it. "+N"
        // counts as inside: a press on it moves focus there first, and its click then closes.
        const onFocusOut = (event: FocusEvent): void => {
            const next = event.relatedTarget as Node | null;
            if (next && !moreHost.current?.contains(next)) setPopover(null);
        };
        // The menu is fixed beside "+N": when the window or the rail moves "+N", it would be left
        // behind.
        const rail = host.current?.parentElement;
        const menuNode = menu.current;
        menuNode?.querySelector<HTMLElement>(".mn_RailPins_row")?.focus();
        document.addEventListener("keydown", onKey);
        document.addEventListener("pointerdown", onPointer);
        menuNode?.addEventListener("focusout", onFocusOut);
        window.addEventListener("resize", close);
        rail?.addEventListener("scroll", close);
        return () => {
            document.removeEventListener("keydown", onKey);
            document.removeEventListener("pointerdown", onPointer);
            menuNode?.removeEventListener("focusout", onFocusOut);
            window.removeEventListener("resize", close);
            rail?.removeEventListener("scroll", close);
        };
    }, [isOpen]);

    if (pins.length === 0) return null;

    const open = (id: string): void => {
        setPopover(null);
        onOpen(id);
    };

    // Up, Down, Home and End move between the menu's rows, wrapping at the ends.
    const onMenuKey = (event: React.KeyboardEvent<HTMLDivElement>): void => {
        const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        if (rows.length === 0) return;
        const at = rows.indexOf(document.activeElement as HTMLElement);
        let next: number;
        if (event.key === "ArrowDown") next = at < 0 ? 0 : (at + 1) % rows.length;
        else if (event.key === "ArrowUp") next = at < 0 ? rows.length - 1 : (at - 1 + rows.length) % rows.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = rows.length - 1;
        else return;
        event.preventDefault();
        rows[next].focus();
    };

    return (
        <div ref={host} className="mn_RailPins" data-testid="rail-pins">
            {pins.slice(0, shown).map((pin) => (
                <button
                    key={pin.id}
                    type="button"
                    className="mj_NavRail_entry mn_RailPin"
                    data-unavailable={pin.unavailable || undefined}
                    data-pin={pin.id}
                    data-open={pin.id === openId ? "true" : undefined}
                    aria-label={pinName(pin)}
                    title={pinName(pin)}
                    onContextMenu={(event) => openPinMenu(pin, event)}
                    onClick={(event) => (pin.unavailable ? openPinMenu(pin, event) : open(pin.id))}
                >
                    <Avatar pin={pin} />
                    <span className="mj_NavRail_label" aria-hidden="true">
                        {pin.label}
                    </span>
                </button>
            ))}
            {folded.length > 0 && (
                <span ref={moreHost} className="mn_RailPins_moreHost">
                    <button
                        ref={moreButton}
                        type="button"
                        className="mj_NavRail_entry mn_RailPin mn_RailPins_more"
                        data-open={folded.some((pin) => pin.id === openId) ? "true" : undefined}
                        aria-label={`${folded.length} more pinned`}
                        title={`${folded.length} more pinned`}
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
                            Pinned
                        </span>
                    </button>
                    {popover && (
                        <div
                            ref={menu}
                            className="mn_RailPins_popover"
                            role="menu"
                            aria-label="More pinned"
                            style={{ top: popover.top, left: popover.left }}
                            onKeyDown={onMenuKey}
                        >
                            {folded.map((pin) => (
                                <button
                                    key={pin.id}
                                    type="button"
                                    role="menuitem"
                                    className="mn_RailPins_row"
                                    data-unavailable={pin.unavailable || undefined}
                                    data-pin={pin.id}
                                    aria-label={pinName(pin)}
                                    onContextMenu={(event) => openPinMenu(pin, event)}
                                    onClick={(event) => (pin.unavailable ? openPinMenu(pin, event) : open(pin.id))}
                                >
                                    <Avatar pin={pin} />
                                    <span className="mn_RailPins_rowLabel">{pin.label}</span>
                                </button>
                            ))}
                        </div>
                    )}
                </span>
            )}
            {pinMenu && onPinAction && (
                <PopoverMenu
                    at={pinMenu.at}
                    label="Pin actions"
                    onClose={() => {
                        pinMenu.opener.focus();
                        setPinMenu(undefined);
                    }}
                    items={[
                        ...(journalPins && !pinMenu.pin.unavailable
                            ? [
                                  {
                                      label: "Edit Pin…",
                                      icon: <FileEditIcon />,
                                      onSelect: () => onPinAction(pinMenu.pin.id, "edit"),
                                  },
                              ]
                            : []),
                        ...(journalPins
                            ? [
                                  {
                                      label: "Move Pin…",
                                      icon: <SwapIcon />,
                                      onSelect: () => onPinAction(pinMenu.pin.id, "move"),
                                  },
                              ]
                            : []),
                        {
                            label: "Unpin",
                            icon: <CloseIcon />,
                            destructive: true,
                            onSelect: () => onPinAction(pinMenu.pin.id, "remove"),
                        },
                    ]}
                />
            )}
        </div>
    );
}

/** Derive the new-look rail's pins in its own chunk, rather than in the chat list. */
export function ConversationRailPins({
    state,
    shownPins,
    inChats,
    needsYouCounts,
    onOpen,
    onPinAction,
}: {
    onPinAction?: (id: string, action: "edit" | "move" | "remove") => void;
    state: ClientState;
    shownPins: ConvoPin[];
    inChats: (conversation: Conversation) => boolean;
    needsYouCounts: ReadonlyMap<string, number>;
    onOpen: (id: string) => void;
}): React.ReactElement | null {
    const journalPins = state.journalPins;
    // The new frame's rail pins: the pins the chat list's Pinned section shows (shownPins, so an
    // archived pin leaves the rail as it leaves that section), in the journal's order, or this
    // browser's own while the journal has none. A pin whose chat is gone, or that this tab has not
    // seen yet, remains manageable through the pin-only actions rather than opening a missing chat.
    const pins = useMemo((): RailPin[] => {
        const byId = new Map(state.conversations.map((conversation) => [conversation.id, conversation]));
        const pins: Array<{ id: string; label: string; emoji: string; unavailable?: boolean }> = journalPins
            ? [...shownPins]
                  .sort((a, b) => a.position - b.position)
                  .map((pin) => ({ id: pin.convo_id, label: pin.label, emoji: pin.emoji, unavailable: pin.missing }))
            : // This browser's pins in the order they were pinned (the set keeps it), not by recency.
              [...state.pinnedIds]
                  .filter((id) => !state.archivedIds.has(id))
                  .flatMap((id) => {
                      const conversation = byId.get(id);
                      return conversation ? [{ id, label: conversation.title, emoji: "" }] : [];
                  });
        return pins.flatMap((pin) => {
            const conversation = byId.get(pin.id);
            return conversation && !pin.unavailable && inChats(conversation)
                ? [
                      {
                          ...pin,
                          unread: conversation.unread_count ?? 0,
                          needsYou: needsYouCounts.get(pin.id) ?? 0,
                          running: conversation.session_state === "running",
                      },
                  ]
                : journalPins && (!conversation || pin.unavailable)
                  ? [{ ...pin, unavailable: true, unread: 0, needsYou: 0, running: false }]
                  : [];
        });
    }, [journalPins, shownPins, state.conversations, state.pinnedIds, state.archivedIds, inChats, needsYouCounts]);
    // Settings covers the chat without closing it, but Tracker and Ops cover the destination.
    const openId = state.trackerView?.open || state.opsView?.open ? undefined : state.selectedConversationId;
    return pins.length ? (
        <RailPins
            pins={pins}
            openId={openId}
            onOpen={onOpen}
            onPinAction={onPinAction}
            journalPins={Boolean(journalPins)}
        />
    ) : null;
}
