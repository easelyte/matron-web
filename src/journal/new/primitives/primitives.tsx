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

import { PrototypeIcon } from "../prototype-icon";
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { Feedback } from "../../feedback";
import { ChevronLeftIcon, CloseIcon, SearchIcon } from "../../icons";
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

/** A 24-high action, with a tint for a recommended answer. */
export function PillButton({
    variant = "filled",
    className,
    ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: "filled" | "outline" | "recommended";
}): React.ReactElement {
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

const KIND_ICONS = {
    question: "kind_q",
    task: "kind_t",
    decision: "kind_d",
    notice: "kind_n",
    approval: "kind_c",
} as const;
const STATUS_ICONS = {
    "needs-you": "status_need",
    working: "status_work",
    done: "status_done",
    failed: "status_fail",
} as const;

export function KindGlyph({ kind, label }: { kind: ItemKind; label?: string }): React.ReactElement {
    return (
        <PrototypeIcon
            name={KIND_ICONS[kind]}
            className={cx("mn_KindGlyph", `mn_KindGlyph_${kind}`)}
            role={label ? "img" : undefined}
            aria-label={label}
        />
    );
}
export function StatusGlyph({ status, label }: { status: StatusTone; label?: string }): React.ReactElement {
    return (
        <PrototypeIcon
            name={STATUS_ICONS[status] ?? "status_need"}
            className={cx("mn_StatusGlyph", `mn_StatusGlyph_${status}`)}
            role={label ? "img" : undefined}
            aria-label={label}
        />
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
    className,
    closeLabel,
    titleRef,
    subtitle,
    back = false,
}: Children & {
    title: string;
    onClose: () => void;
    footer?: React.ReactNode;
    confirmation?: boolean;
    busy?: boolean;
    className?: string;
    closeLabel?: string;
    titleRef?: React.Ref<HTMLHeadingElement>;
    subtitle?: React.ReactNode;
    back?: boolean;
}): React.ReactElement {
    const scrim = useRef<HTMLDivElement>(null);
    const titleId = useId();
    const heading = (
        <h2 id={titleId} className="mn_Sheet_title" ref={titleRef} tabIndex={titleRef ? -1 : undefined}>
            {title}
        </h2>
    );
    useFocusTrap(scrim);
    return createPortal(
        <div
            {...NEW_LOOK}
            ref={scrim}
            className={cx("mn_Sheet_scrim", confirmation && "mn_Sheet_confirm", className)}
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
                    {back && (
                        <button
                            className="mn_Sheet_close mn_Sheet_back mn_Glass mn_Glass_capsule mn_Glass_header"
                            type="button"
                            aria-label="Back"
                            onClick={onClose}
                        >
                            <ChevronLeftIcon aria-hidden />
                        </button>
                    )}
                    {subtitle ? (
                        <div>
                            {heading}
                            {subtitle}
                        </div>
                    ) : (
                        heading
                    )}
                    {!back &&
                        (closeLabel ? (
                            <PillButton
                                className="mn_Sheet_textClose"
                                variant="outline"
                                disabled={busy}
                                onClick={onClose}
                            >
                                {closeLabel}
                            </PillButton>
                        ) : (
                            <button
                                type="button"
                                className="mn_Sheet_close"
                                aria-label="Close"
                                disabled={busy}
                                onClick={onClose}
                            >
                                <CloseIcon />
                            </button>
                        ))}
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
    disabled?: boolean;
    /** Why it is disabled, in one line under the label. */
    note?: string;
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

const MENU_ITEM = '[role^="menuitem"]:not(:disabled)';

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
    heading,
    empty,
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
    heading?: string;
    empty?: string;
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
        const margin = Number.parseFloat(getComputedStyle(el).getPropertyValue("--matron-space-4")) || 0;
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
            {heading && <div className="mn_Menu_caption">{heading}</div>}
            {!items.length && empty && <div className="mn_Menu_caption">{empty}</div>}
            {items.map((item, index) => (
                <React.Fragment key={`${index}-${item.label}`}>
                    {item.separated && <div className="mn_Menu_separator" role="separator" />}
                    <button
                        type="button"
                        role={item.checked === undefined ? "menuitem" : "menuitemradio"}
                        aria-checked={item.checked}
                        className={cx("mn_Menu_item", item.destructive && "mn_Menu_item_destructive")}
                        disabled={item.disabled}
                        onClick={() => {
                            item.onSelect();
                            onClose("select");
                        }}
                    >
                        <span className="mn_Menu_icon" aria-hidden="true">
                            {item.icon}
                        </span>
                        {heading ? <span className="mn_Menu_label">{item.label}</span> : item.label}
                        {item.note && <small className="mn_Menu_note">{item.note}</small>}
                    </button>
                </React.Fragment>
            ))}
        </div>,
        document.body,
    );
}

export { Toast } from "./Toast";
import { Toast } from "./Toast";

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
