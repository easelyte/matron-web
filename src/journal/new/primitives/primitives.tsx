/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * New-look primitives from the shared design (components.md in matron-design): count badge,
 * pills, status glyphs, search capsule, sheet, popover menu, toast and glass. They are only
 * rendered by screens in the `new` look (see ../../look.ts), and their styles in primitives.pcss
 * are scoped under [data-look="new"]. Sheet, menu and toast render into document.body, so they
 * carry data-look="new" on their own root.
 *
 * Styles use design tokens only. No primitive starts a timer or runs in the background: a toast
 * stays until its owner removes it, and the menu listens for outside presses only while open.
 */

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { Feedback } from "../../feedback";
import { CheckIcon, CloseIcon, Icon, SearchIcon } from "../../icons";
import { useFocusTrap } from "../../use-focus-trap";
import "./primitives.pcss";

type Children = { children?: React.ReactNode };

function cx(...names: Array<string | false | null | undefined>): string {
    return names.filter(Boolean).join(" ");
}

const NEW_LOOK = { "data-look": "new" } as const;

/* ---------- Count badge ---------- */

export type BadgeSize = "header" | "nav";
export type BadgeTone = "needs-you" | "accent";

/** The text a count badge shows: hidden at zero unless asked, "99+" from 100. */
export function badgeLabel(count: number, showZero = false): string | null {
    if (!Number.isFinite(count) || count < 0) return null;
    if (count === 0) return showZero ? "0" : null;
    return count > 99 ? "99+" : String(Math.floor(count));
}

export function CountBadge({
    count,
    size = "header",
    tone = "needs-you",
    showZero = false,
    label,
}: {
    count: number;
    size?: BadgeSize;
    tone?: BadgeTone;
    showZero?: boolean;
    /** Accessible name, e.g. "13 need you". Defaults to the number. */
    label?: string;
}): React.ReactElement | null {
    const text = badgeLabel(count, showZero);
    if (text === null) return null;
    return (
        <span className={cx("mn_CountBadge", `mn_CountBadge_${size}`, `mn_CountBadge_${tone}`)} aria-label={label}>
            {text}
        </span>
    );
}

/* ---------- Pills ---------- */

/** The row button: one filled (recommended) or outline action, 24 high. */
export function PillButton({
    variant = "filled",
    className,
    ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "filled" | "outline" }): React.ReactElement {
    return <button type="button" className={cx("mn_PillButton", `mn_PillButton_${variant}`, className)} {...props} />;
}

export type StatusTone = "needs-you" | "working" | "done" | "failed";

/** A status chip such as "Needs you" in an item header: status-coloured text on a tint of it. */
export function StatusPill({
    tone,
    children,
    icon = true,
}: Children & { tone: StatusTone; icon?: boolean }): React.ReactElement {
    return (
        <span className={cx("mn_StatusPill", `mn_StatusPill_${tone}`)}>
            {icon && <StatusGlyph status={tone} />}
            {children}
        </span>
    );
}

/* ---------- Status glyphs ---------- */

export type ItemKind = "question" | "task" | "decision" | "notice" | "approval";

const KIND_PATHS: Record<ItemKind, React.ReactNode> = {
    question: (
        <>
            <circle cx="12" cy="12" r="9" />
            <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6" />
            <path d="M12 17h.01" />
        </>
    ),
    task: (
        <>
            <rect x="4" y="4" width="16" height="16" rx="3" />
            <path d="m8.5 12 2.5 2.5 4.5-5" />
        </>
    ),
    decision: (
        <>
            <path d="M12 4v16M7 20h10M5 7h14" />
            <path d="m5 7-3 6a3 3 0 0 0 6 0zM19 7l-3 6a3 3 0 0 0 6 0z" />
        </>
    ),
    notice: (
        <>
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
            <circle cx="12" cy="12" r="3" />
        </>
    ),
    approval: (
        <>
            <path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6z" />
            <path d="m9 12 2 2 4-4" />
        </>
    ),
};

/** The 18 glyph that leads an item row, in the tertiary text colour. */
export function KindGlyph({ kind, label }: { kind: ItemKind; label?: string }): React.ReactElement {
    return (
        <Icon
            className={cx("mn_KindGlyph", `mn_KindGlyph_${kind}`)}
            role={label ? "img" : undefined}
            aria-label={label}
            aria-hidden={label ? undefined : true}
        >
            {KIND_PATHS[kind]}
        </Icon>
    );
}

/** A small status mark: a ring for needs-you, a pulse-free dot for working, a check, a cross. */
export function StatusGlyph({ status, label }: { status: StatusTone; label?: string }): React.ReactElement {
    const a11y = label ? { role: "img", "aria-label": label } : { "aria-hidden": true as const };
    const className = cx("mn_StatusGlyph", `mn_StatusGlyph_${status}`);
    if (status === "done") return <CheckIcon className={className} {...a11y} />;
    if (status === "failed") return <CloseIcon className={className} {...a11y} />;
    return (
        <Icon className={className} {...a11y}>
            {status === "needs-you" ? (
                <>
                    <circle cx="12" cy="12" r="8" />
                    <circle cx="12" cy="12" r="3" fill="currentColor" />
                </>
            ) : (
                <circle cx="12" cy="12" r="5" fill="currentColor" stroke="none" />
            )}
        </Icon>
    );
}

/** The box chip on a row's meta line: a coloured dot and the box name. */
export function BoxChip({ name, tone = "working" }: { name: string; tone?: StatusTone }): React.ReactElement {
    return (
        <span className="mn_BoxChip">
            <span className={cx("mn_BoxChip_dot", `mn_BoxChip_dot_${tone}`)} aria-hidden="true" />
            {name}
        </span>
    );
}

/* ---------- Glass ---------- */

/** A translucent surface with a blurred backdrop and a rim; solid where transparency is reduced. */
export function Glass({
    as: Tag = "div",
    className,
    shape = "card",
    ...props
}: React.HTMLAttributes<HTMLElement> & {
    as?: "div" | "section" | "header" | "nav";
    shape?: "card" | "capsule" | "sheet";
}): React.ReactElement {
    return <Tag className={cx("mn_Glass", `mn_Glass_${shape}`, className)} {...props} />;
}

/* ---------- Search capsule ---------- */

export function SearchCapsule({
    value,
    onChange,
    placeholder = "Search",
    variant = "field",
    onCancel,
    autoFocus,
    label,
    inputRef,
    onEnter,
    id,
    maxLength,
    testId,
    className,
    autoComplete,
}: {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    /** `field`: the flat Mac and web field. `glass`: the iPhone capsule opened from the header. */
    variant?: "field" | "glass";
    /** Shows a Cancel link after the field (the glass variant's way out). */
    onCancel?: () => void;
    autoFocus?: boolean;
    label?: string;
    /** The input element, for a caller that moves focus into it. */
    inputRef?: React.RefObject<HTMLInputElement | null>;
    /** Enter pressed in the field (not while an input method is composing). */
    onEnter?: () => void;
    id?: string;
    maxLength?: number;
    testId?: string;
    /** Extra classes on the input, e.g. a screen's hook. */
    className?: string;
    /** The input's autocomplete; unset leaves the browser's default. */
    autoComplete?: string;
}): React.ReactElement {
    const ownInput = useRef<HTMLInputElement>(null);
    const input = inputRef ?? ownInput;
    return (
        <div className={cx("mn_SearchCapsule", `mn_SearchCapsule_${variant}`)}>
            <label className={cx("mn_SearchCapsule_box", variant === "glass" && "mn_Glass mn_Glass_capsule")}>
                <SearchIcon className="mn_SearchCapsule_icon" />
                <input
                    ref={input}
                    id={id}
                    data-testid={testId}
                    type="search"
                    className={cx("mn_SearchCapsule_input", className)}
                    value={value}
                    placeholder={placeholder}
                    aria-label={label ?? placeholder}
                    autoFocus={autoFocus}
                    autoComplete={autoComplete}
                    maxLength={maxLength}
                    onChange={(event) => onChange(event.target.value)}
                    onKeyDown={(event) => {
                        // Not while an input method is composing (Safari reports that as key code 229).
                        if (event.key === "Enter" && onEnter && !event.nativeEvent.isComposing && event.keyCode !== 229)
                            onEnter();
                        if (event.key === "Escape" && value) {
                            event.stopPropagation();
                            onChange("");
                        }
                    }}
                />
                {value && (
                    <button
                        type="button"
                        className="mn_SearchCapsule_clear"
                        aria-label="Clear search"
                        onClick={() => {
                            onChange("");
                            input.current?.focus();
                        }}
                    >
                        <CloseIcon />
                    </button>
                )}
            </label>
            {onCancel && (
                <button type="button" className="mn_SearchCapsule_cancel" onClick={onCancel}>
                    Cancel
                </button>
            )}
        </div>
    );
}

/* ---------- Sheet ---------- */

export function Sheet({
    title,
    onClose,
    children,
    footer,
    confirmation = false,
    busy = false,
}: Children & {
    title: string;
    onClose: () => void;
    footer?: React.ReactNode;
    confirmation?: boolean;
    busy?: boolean;
}): React.ReactElement {
    const scrim = useRef<HTMLDivElement>(null);
    const titleId = useId();
    useFocusTrap(scrim);
    return createPortal(
        <div
            {...NEW_LOOK}
            ref={scrim}
            className={cx("mn_Sheet_scrim", confirmation && "mn_Sheet_confirm")}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            onKeyDown={(event) => {
                if (event.key === "Escape") {
                    event.stopPropagation();
                    if (!busy) onClose();
                }
            }}
            onMouseDown={(event) => {
                if (!busy && event.target === event.currentTarget) onClose();
            }}
        >
            <div className="mn_Sheet">
                <header className="mn_Sheet_header">
                    <h2 id={titleId} className="mn_Sheet_title">
                        {title}
                    </h2>
                    <button
                        type="button"
                        className="mn_Sheet_close"
                        aria-label="Close"
                        disabled={busy}
                        onClick={onClose}
                    >
                        <CloseIcon />
                    </button>
                </header>
                <div className="mn_Sheet_body">{children}</div>
                {footer && <footer className="mn_Sheet_footer">{footer}</footer>}
            </div>
        </div>,
        document.body,
    );
}

/* ---------- Popover menu ---------- */

export type MenuItem = {
    label: string;
    onSelect: () => void;
    icon?: React.ReactNode;
    destructive?: boolean;
    /** Draws a divider above this item. */
    separated?: boolean;
    /** Set on every item of a pick-one menu: the item is a menuitemradio, and the checked one has focus on open. */
    checked?: boolean;
};

/** Why a menu closed: an item was chosen, Escape, or a press outside it. */
export type MenuCloseReason = "select" | "escape" | "outside";

/** Keeps a box of the given size inside the viewport, starting at the pointer. */
export function placeAt(
    point: { x: number; y: number },
    size: { width: number; height: number },
    viewport: { width: number; height: number },
    margin: number,
): { left: number; top: number } {
    const left = Math.max(margin, Math.min(point.x, viewport.width - size.width - margin));
    const top =
        point.y + size.height + margin <= viewport.height
            ? point.y
            : Math.max(margin, Math.min(point.y - size.height, viewport.height - size.height - margin));
    return { left, top };
}

const MENU_ITEM = '[role="menuitem"], [role="menuitemradio"]';

/**
 * An opaque or glass menu opened at the pointer. The first item (or the checked one) has focus on
 * open; Tab, Shift+Tab and the arrow keys move through the items; Escape or a press outside closes
 * it. `align="end"` puts the menu's right edge at `at.x`. A press on `anchor` (the button that
 * opened the menu) is left to that button, which toggles the menu itself.
 */
export function PopoverMenu({
    at,
    items,
    onClose,
    label,
    className,
    align = "start",
    anchor,
    variant = "opaque",
}: {
    at: { x: number; y: number };
    variant?: "opaque" | "glass";
    items: MenuItem[];
    onClose: (reason: MenuCloseReason) => void;
    label?: string;
    className?: string;
    align?: "start" | "end";
    anchor?: React.RefObject<HTMLElement | null>;
}): React.ReactElement {
    const menu = useRef<HTMLDivElement>(null);
    const [place, setPlace] = useState<{ left: number; top: number }>({ left: at.x, top: at.y });

    useLayoutEffect(() => {
        const el = menu.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const margin = Number.parseFloat(getComputedStyle(el).getPropertyValue("--mn-menu-margin")) || 0;
        setPlace(
            placeAt(
                align === "end" ? { x: at.x - rect.width, y: at.y } : at,
                { width: rect.width, height: rect.height },
                { width: window.innerWidth, height: window.innerHeight },
                margin,
            ),
        );
        (el.querySelector<HTMLElement>('[aria-checked="true"]') ?? el.querySelector<HTMLElement>(MENU_ITEM))?.focus();
    }, [at, align]);

    useEffect(() => {
        const onPointer = (event: PointerEvent): void => {
            const target = event.target as Node;
            if (menu.current?.contains(target) || anchor?.current?.contains(target)) return;
            onClose("outside");
        };
        document.addEventListener("pointerdown", onPointer, true);
        return () => document.removeEventListener("pointerdown", onPointer, true);
    }, [onClose, anchor]);

    const move = (step: number): void => {
        const all = [...(menu.current?.querySelectorAll<HTMLElement>(MENU_ITEM) ?? [])];
        if (!all.length) return;
        const index = all.indexOf(document.activeElement as HTMLElement);
        all[(index + step + all.length) % all.length].focus();
    };

    return createPortal(
        <div
            {...NEW_LOOK}
            ref={menu}
            className={cx("mn_Menu", variant === "glass" && "mn_Menu_glass", className)}
            role="menu"
            aria-label={label}
            style={{ left: place.left, top: place.top }}
            onKeyDown={(event) => {
                if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    onClose("escape");
                } else if (event.key === "Tab" || event.key === "ArrowDown" || event.key === "ArrowUp") {
                    event.preventDefault();
                    move(event.key === "ArrowUp" || (event.key === "Tab" && event.shiftKey) ? -1 : 1);
                }
            }}
        >
            {items.map((item, index) => (
                <React.Fragment key={`${index}-${item.label}`}>
                    {item.separated && <div className="mn_Menu_separator" role="separator" />}
                    <button
                        type="button"
                        role={item.checked === undefined ? "menuitem" : "menuitemradio"}
                        aria-checked={item.checked}
                        className={cx("mn_Menu_item", item.destructive && "mn_Menu_item_destructive")}
                        onClick={() => {
                            item.onSelect();
                            onClose("select");
                        }}
                    >
                        <span className="mn_Menu_icon" aria-hidden="true">
                            {item.icon}
                        </span>
                        {item.label}
                    </button>
                </React.Fragment>
            ))}
        </div>,
        document.body,
    );
}

/* ---------- Toast ---------- */

/**
 * A glass toast at the top right of the window. It stays until its owner removes it (no timer here):
 * the owner decides when, for instance on the next user action.
 */
export function Toast({
    children,
    tone = "working",
    action,
    onDismiss,
    placement = "top",
}: Children & {
    tone?: StatusTone;
    action?: { label: string; onSelect: () => void };
    onDismiss?: () => void;
    /** "bottom" centres it above the composer and tab bar, for a toast that can stay up a while. */
    placement?: "top" | "bottom";
}): React.ReactElement {
    const region = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (placement !== "top") return;
        const place = (): void => {
            const visible = (selector: string): HTMLElement | undefined =>
                [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.offsetWidth && el.offsetHeight);
            // A sheet is the active content pane while open. Otherwise the timeline starts
            // below the header, Find, summary and any nudge; on the list use its scroll area.
            const sheetHead = visible(
                ".mn_Cs_head,.mn_Sheet_head,.mj_NewSessionSheet_head,.mj_SettingsSheet_head,.mj_EventSource_head",
            );
            const timeline = visible(".mj_ChatView_timeline");
            const contentHeader = visible(".mj_ChatView_wrapper header");
            const list = visible(".mj_ConversationList");
            const anchor = sheetHead ?? timeline ?? contentHeader ?? list;
            const rect = anchor?.getBoundingClientRect();
            const scroll =
                anchor === timeline ? timeline?.querySelector<HTMLElement>(".mj_ChatView_messagePanel") : undefined;
            const scrollbar = scroll ? scroll.offsetWidth - scroll.clientWidth : 0;
            if (!region.current) return;
            region.current.style.setProperty(
                "--mn-toast-top",
                `${anchor === timeline || anchor === list ? (rect?.top ?? 0) : (rect?.bottom ?? 0)}px`,
            );
            region.current.style.setProperty(
                "--mn-toast-right",
                `${rect ? Math.max(0, window.innerWidth - rect.right) + scrollbar : 0}px`,
            );
            region.current.style.setProperty("--mn-toast-left", `${rect?.left ?? 0}px`);
        };
        place();
        const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : undefined;
        const observe = (): void => {
            document
                .querySelectorAll(".mj_ChatView_timeline,.mj_ConversationList,.mj_ChatView_wrapper,.mj_ChatHeader")
                .forEach((el) => observer?.observe(el));
            place();
        };
        observe();
        const mutation = new MutationObserver(observe);
        const app = document.querySelector(".mj_App");
        if (app) mutation.observe(app, { childList: true, subtree: true });
        window.addEventListener("resize", place);
        return () => {
            observer?.disconnect();
            mutation.disconnect();
            window.removeEventListener("resize", place);
        };
    }, [placement]);
    return createPortal(
        <div
            ref={region}
            {...NEW_LOOK}
            className={cx("mn_ToastRegion", placement === "bottom" && "mn_ToastRegion_bottom")}
        >
            <div
                className={cx("mn_Toast mn_Glass mn_Glass_capsule", `mn_Toast_${tone}`)}
                role={tone === "failed" ? "alert" : "status"}
            >
                <span className="mn_Toast_text">{children}</span>
                {action && (
                    <button type="button" className="mn_Toast_action" onClick={action.onSelect}>
                        {action.label}
                    </button>
                )}
                {onDismiss && (
                    <button type="button" className="mn_Toast_dismiss" aria-label="Dismiss" onClick={onDismiss}>
                        <CloseIcon />
                    </button>
                )}
            </div>
        </div>,
        document.body,
    );
}

/** Prototype lifetime for ordinary feedback; persistent connection/update prompts use Toast directly. */
export const FEEDBACK_TOAST_MS = 4200;
export function FeedbackToast({
    feedback,
    onExpire,
}: {
    feedback: Feedback;
    onExpire: () => void;
}): React.ReactElement {
    const expire = useRef(onExpire);
    expire.current = onExpire;
    useEffect(() => {
        const timer = window.setTimeout(() => expire.current(), FEEDBACK_TOAST_MS);
        return () => window.clearTimeout(timer);
    }, [feedback]);
    const notice: Extract<Feedback, { message: string }> =
        "copyOk" in feedback
            ? { message: feedback.copyOk ? "Copied" : "Copy failed", failed: !feedback.copyOk }
            : "sendFailure" in feedback
              ? { message: `Couldn’t send ${feedback.sendFailure}`, failed: true }
              : feedback;
    return (
        <Toast
            tone={notice.failed ? "failed" : "done"}
            action={
                notice.undo
                    ? {
                          label: "Undo",
                          onSelect: () => {
                              expire.current();
                              notice.undo?.();
                          },
                      }
                    : undefined
            }
        >
            {notice.message}
        </Toast>
    );
}
