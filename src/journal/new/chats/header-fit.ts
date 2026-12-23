/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { chatRowTitle } from "./titles";
import type React from "react";

import { CHAT_PANE_NARROW_PX } from "../../chats-look";
import { usageOrderRank } from "../../status";
import type { BoxStatusLimitLine, ClientState, Conversation, SessionStatus } from "../../types";
import { modelWeekId } from "../boxes/model";

type UsageMeter = NonNullable<SessionStatus["limits"]>[number];

/**
 * What the header shows. On the phone, step counts the available action slots. The desktop row (step 0) lists the
 * items it has moved out (`hidden`) and the subtitle field that ends the line (`tail`), which may
 * end in an ellipsis.
 */
export type HeaderFit = { step: number; hidden: readonly HeaderItemKey[]; tail?: SubtitleKey };

/** New look: account meters first, box vitals last (the old look keeps its own order). */
export function newHeaderMeters(meters: NonNullable<SessionStatus["limits"]>): NonNullable<SessionStatus["limits"]> {
    const rank = (meter: NonNullable<SessionStatus["limits"]>[number]): number => {
        const base = usageOrderRank(meter);
        return base < 2 ? base + 7 : base === 4 ? 5 : base === 5 ? 4 : base;
    };
    return meters
        .map((meter, index) => ({ meter, index }))
        .sort((a, b) => rank(a.meter) - rank(b.meter) || a.index - b.index)
        .map((entry) => entry.meter);
}

const PHONE_HEADER_PRIORITY: readonly HeaderItemKey[] = [
    "find",
    "requests",
    ...(process.env.MATRON_DOCS === "1" ? ["docs" as const] : []),
    "media",
    "gauge",
    "tasks",
    "compact",
];

/** The Coordinator's phone action slots, reserving Find, Your requests and a separate cell for ⋯. */
export function phoneHeaderStep(available: number, buttonWidth: number): number {
    return Math.max(2, Math.min(PHONE_HEADER_PRIORITY.length, Math.floor(available / buttonWidth) - 1));
}

/** The available actions that did not fit, in priority order. */
export function phoneHiddenItems(step: number, present: readonly HeaderItemKey[]): HeaderItemKey[] {
    return PHONE_HEADER_PRIORITY.filter((key) => present.includes(key)).slice(step);
}

// ---------- The desktop row ----------

/** The subtitle's fields, in their reading order: box · agent · model and effort · working folder. */
export const SUBTITLE_KEYS = ["box", "agent", "model", "folder"] as const;
export type SubtitleKey = (typeof SUBTITLE_KEYS)[number];

/** Everything in the row that can move out of it, by key. */
export type HeaderItemKey =
    | SubtitleKey
    | "requests"
    | "routines"
    | "find"
    | "gauge"
    | "tasks"
    | "col1"
    | "col2"
    | "docs"
    | "media"
    | "quiet"
    | "compact"
    | "rooms"
    | "mission";

/**
 * Highest priority first (prototype r38g `headerPriority`). Back, the avatar, the title (down to
 * TITLE_MIN_CH) and ⋯ are reserved. A Coordinator has Your requests and Quiet view where a chat
 * has Compact and Rooms; an item a header does not have is skipped.
 */
export const HEADER_PRIORITY: readonly HeaderItemKey[] = [
    "requests",
    "find",
    "gauge",
    "tasks",
    "box",
    "routines",
    "col1",
    "col2",
    "agent",
    "model",
    "folder",
    ...(process.env.MATRON_DOCS === "1" ? ["docs" as const] : []),
    "media",
    "quiet",
    "compact",
    "rooms",
    "mission",
];

/** The pane width (px) from which a meter column may show; column 2 leaves first. */
export const METER_MIN_WIDTH: Readonly<Partial<Record<HeaderItemKey, number>>> = { col1: 860, col2: 1000 };

/** Find never moves into ⋯. */
export const ALWAYS_VISIBLE: ReadonlySet<HeaderItemKey> = new Set(["find"]);

/** The title keeps at least this many `ch` of its font, or its whole text when shorter. */
export const TITLE_MIN_CH = 16;

/** The width (in `ch` of its own font) the last subtitle field keeps while it ends in an ellipsis. */
export const SUBTITLE_PREVIEW_CH: Readonly<Record<SubtitleKey, number>> = { box: 9, agent: 7, model: 9, folder: 18 };

/**
 * The prototype's fit: every item present is in the row, except the meter columns the pane is too
 * narrow for; then, from the lowest priority up, items leave until `fits` accepts what is left.
 * `fits` sees the set of hidden items. Returns that set (in priority order). The `keep` items (one
 * whose panel is open) stay in the row whatever their priority, as Find does.
 */
export function fitHeaderItems(
    present: Iterable<HeaderItemKey>,
    paneWidth: number,
    fits: (hidden: ReadonlySet<HeaderItemKey>) => boolean,
    keep: ReadonlySet<HeaderItemKey> = new Set(),
): HeaderItemKey[] {
    const have = new Set(present);
    const order = HEADER_PRIORITY.filter((key) => have.has(key));
    const hidden = new Set(order.filter((key) => !keep.has(key) && (METER_MIN_WIDTH[key] ?? 0) > paneWidth));
    for (let index = order.length - 1; index >= 0 && !fits(hidden); index--) {
        if (!ALWAYS_VISIBLE.has(order[index]) && !keep.has(order[index])) hidden.add(order[index]);
    }
    return order.filter((key) => hidden.has(key));
}

/** The last subtitle field still in the row: the one that may end in an ellipsis. */
export function subtitleTail(
    present: Iterable<HeaderItemKey>,
    hidden: ReadonlySet<HeaderItemKey>,
): SubtitleKey | undefined {
    const have = new Set(present);
    return SUBTITLE_KEYS.filter((key) => have.has(key) && !hidden.has(key)).at(-1);
}

/** What a header without layout (a test, a list row's menu) knows about its row. */
export interface HeaderEstimate {
    present: readonly HeaderItemKey[];
    /** The title's text; its length stands for its width. */
    title?: string;
    /** Each subtitle field's text. */
    parts?: Partial<Record<SubtitleKey, string>>;
}

// Nominal geometry for the estimate (the new look's header at 1x): 12px padding each side, the
// 36px avatar, 18px between avatar, text and controls, 32px buttons 4px apart, a meter column
// with its 18px lead, and average advances for the 15px title and the 12px subtitle.
const ESTIMATE = { chrome: 12 + 36 + 18 + 18 + 12, button: 36, column: 150, title: 7.5, meta: 6.5, metaGap: 8 };

/**
 * The fit without layout: the same priority and meter gates, with nominal widths. The live header
 * replaces it with measured text and controls (observeHeaderFit) as soon as it is laid out.
 */
export function estimateHeaderFit(paneWidth: number, { present, title = "", parts = {} }: HeaderEstimate): HeaderFit {
    const room = paneWidth - ESTIMATE.chrome;
    const titleMin = Math.min(title.length, TITLE_MIN_CH) * ESTIMATE.title;
    const fits = (hidden: ReadonlySet<HeaderItemKey>): boolean => {
        const shown = present.filter((key) => !hidden.has(key));
        const buttons = shown.filter((key) => !SUBTITLE_KEYS.includes(key as SubtitleKey) && key !== "mission");
        const columns = buttons.filter((key) => key === "col1" || key === "col2").length;
        const controls = (buttons.length - columns + 1) * ESTIMATE.button + columns * ESTIMATE.column;
        const tail = subtitleTail(present, hidden);
        const fields = SUBTITLE_KEYS.filter((key) => shown.includes(key));
        const subtitle = fields.reduce(
            (sum, key) => {
                const chars = (parts[key] ?? "").length;
                return sum + Math.min(chars, key === tail ? SUBTITLE_PREVIEW_CH[key] : chars) * ESTIMATE.meta;
            },
            Math.max(0, fields.length - 1) * ESTIMATE.metaGap,
        );
        return room - controls >= Math.max(titleMin, subtitle);
    };
    const hidden = fitHeaderItems(present, paneWidth, fits);
    return { step: 0, hidden, tail: subtitleTail(present, new Set(hidden)) };
}

const sameFit = (a: HeaderFit | undefined, b: HeaderFit): boolean =>
    !!a && a.step === b.step && a.tail === b.tail && a.hidden.join() === b.hidden.join();

/**
 * Fits the desktop row from its measured content. Every element carrying `data-header-item` is
 * an item; `[data-header-usage]` holds the meter columns and leaves with the last of them. An
 * item is in the row while the title keeps TITLE_MIN_CH (or its whole text) and the subtitle,
 * with its last field cut to its preview, fits the text column. The state is left in the DOM
 * (`hidden`, `data-header-tail`) and returned; React renders the same values from it.
 *
 * An item with an open panel (its trigger `aria-expanded`) stays in the row: hiding it would take
 * the panel and its focus with it, so a window resized under an open Session status panel closed
 * it. The meter columns' panel keeps the columns that show. Closing the panel refits the row.
 */
function fitDesktopRow(
    header: HTMLElement,
    hold?: { focused: Element; previous: readonly HeaderItemKey[] },
): HeaderFit | undefined {
    const heading = header.querySelector<HTMLElement>(".mj_ChatHeader_heading");
    const text = heading?.querySelector<HTMLElement>(".mj_ChatHeader_truncated");
    if (!heading || !text) return;
    const nodes = new Map<HeaderItemKey, HTMLElement[]>();
    for (const node of header.querySelectorAll<HTMLElement>("[data-header-item]")) {
        const key = node.dataset.headerItem as HeaderItemKey;
        nodes.set(key, [...(nodes.get(key) ?? []), node]);
    }
    const present = [...nodes.keys()];
    const usage = header.querySelector<HTMLElement>("[data-header-usage]");
    const meta = header.querySelector<HTMLElement>(".mj_HeaderMeta");

    const range = document.createRange();
    range.selectNodeContents(text);
    const natural = range.getBoundingClientRect().width;
    const font = getComputedStyle(text);
    const canvas = document.createElement("canvas").getContext("2d");
    let ch = parseFloat(font.fontSize) / 2;
    if (canvas) {
        canvas.font = `${font.fontStyle} ${font.fontWeight} ${font.fontSize} ${font.fontFamily}`;
        ch = canvas.measureText("0").width || ch;
    }
    const titleMin = Math.min(natural, TITLE_MIN_CH * ch);

    const apply = (hidden: ReadonlySet<HeaderItemKey>): SubtitleKey | undefined => {
        for (const [key, list] of nodes) for (const node of list) node.hidden = hidden.has(key);
        if (usage) usage.hidden = !(["col1", "col2"] as const).some((key) => nodes.has(key) && !hidden.has(key));
        const tail = subtitleTail(present, hidden);
        for (const key of SUBTITLE_KEYS) {
            for (const node of nodes.get(key) ?? []) {
                if (key === tail) node.setAttribute("data-header-tail", "");
                else node.removeAttribute("data-header-tail");
            }
        }
        return tail;
    };
    const fits = (hidden: ReadonlySet<HeaderItemKey>): boolean => {
        apply(hidden);
        if (heading.getBoundingClientRect().width + 0.1 < titleMin) return false;
        if (!meta) return true;
        const available = meta.getBoundingClientRect().width;
        meta.classList.add("mn_HeaderMeta_measure");
        const needed = meta.getBoundingClientRect().width;
        meta.classList.remove("mn_HeaderMeta_measure");
        return available + 0.1 >= needed;
    };
    const keep = new Set<HeaderItemKey>();
    for (const [key, list] of nodes)
        if (list.some((node) => node.querySelector('[aria-expanded="true"]'))) keep.add(key);
    if (usage?.querySelector('[aria-expanded="true"]')) {
        for (const key of ["col1", "col2"] as const) if (nodes.get(key)?.some((node) => !node.hidden)) keep.add(key);
    }
    const hidden = fitHeaderItems(present, header.getBoundingClientRect().width, fits, keep);
    // `hold`: a fit that would hide the focused item is not applied yet (the previous fit is put
    // back); the confirming fit a frame later decides, so a passing layout cannot drop focus.
    const focusedKey = hold?.focused.closest<HTMLElement>("[data-header-item]")?.dataset.headerItem;
    if (hold && focusedKey && hidden.includes(focusedKey as HeaderItemKey)) {
        apply(new Set(hold.previous));
        return;
    }
    const tail = apply(new Set(hidden));
    return { step: 0, hidden, tail };
}

/** The Coordinator's phone fold step, from its natural meta line (see phoneHeaderStep). */
function phoneStep(header: HTMLElement, content: number): number | undefined {
    const px = (prop: string): number => parseFloat(getComputedStyle(header).getPropertyValue(prop)) || 0;
    // The phone draws 36px cells in a 44px capsule. Reserve the natural meta line
    // (including the mission number) or the 6rem title stub.
    const meta = header.querySelector<HTMLElement>(".mj_HeaderMeta");
    const controls = header.querySelector<HTMLElement>(".mj_HeaderControls");
    const button = controls?.querySelector<HTMLElement>(".mj_HeaderOverflowTrigger");
    if (!controls || !button) return;
    let natural = 0;
    if (meta) {
        // The box and model are flex:none on the phone; the folder
        // is display:none. Their unclipped widths remain available
        // without taking the meta line out of flow (which would
        // temporarily change the header height and the scroll anchor).
        const parts = Array.from(meta.children, (part) => part.getBoundingClientRect().width).filter(Boolean);
        natural =
            parts.reduce((sum, width) => sum + width, 0) +
            Math.max(0, parts.length - 1) * (parseFloat(getComputedStyle(meta).columnGap) || 0);
    }
    const chip = header.querySelector<HTMLElement>(".mj_MissionChip_trigger");
    if (chip?.getBoundingClientRect().width) {
        natural +=
            chip.getBoundingClientRect().width +
            (parseFloat(getComputedStyle(chip.parentElement!.parentElement!).columnGap) || 0);
    }
    const stub = 6 * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
    const leading = Array.from(
        header.querySelectorAll<HTMLElement>(":scope > .mj_BackButton, :scope > .mn_ChatStatusAvatar"),
    )
        .map((element) => element.getBoundingClientRect().width)
        .filter(Boolean);
    const controlStyle = getComputedStyle(controls);
    const available =
        content -
        leading.reduce((sum, width) => sum + width, 0) -
        (leading.length + 1) * px("column-gap") -
        (parseFloat(controlStyle.paddingLeft) || 0) -
        (parseFloat(controlStyle.paddingRight) || 0) -
        Math.max(stub, natural) -
        16;
    const buttonWidth = button.getBoundingClientRect().width;
    return buttonWidth > 0 ? phoneHeaderStep(available, buttonWidth) : undefined;
}

/**
 * Keeps the header's fit current: on the header's own size (the pane, not the window: the list
 * divider and side panes change it), on any change of its content and on font load. A phone
 * window uses the Coordinator's fold steps here; regular phone chats have a fixed action row
 * and do not call this observer. Elsewhere the desktop row is fitted from measured widths
 * (fitDesktopRow). Before layout, the Coordinator starts with two phone action slots and the
 * desktop uses the caller's estimate.
 */
export function observeHeaderFit(
    header: HTMLElement,
    setFit: React.Dispatch<React.SetStateAction<HeaderFit | undefined>>,
): () => void {
    let active = true;
    let frame: number | undefined;
    let mutations: MutationObserver | undefined;
    let check: number | undefined;
    let last: HeaderFit | undefined;
    const measure = (confirm = false): void => {
        frame = undefined;
        const phone = window.innerWidth <= CHAT_PANE_NARROW_PX;
        if (!active || (!phone && !header.clientWidth)) return;
        // A fit can run inside a passing layout (the shell mid-reflow). When the header is back
        // by the time the ResizeObservers look, they report nothing, so every fit is confirmed
        // by a second one in the next frame.
        if (!confirm) {
            if (check !== undefined) cancelAnimationFrame(check);
            check = requestAnimationFrame(() => {
                check = undefined;
                measure(true);
            });
        }
        const focused = header.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
        let next: HeaderFit | undefined;
        if (phone) {
            const css = getComputedStyle(header);
            const content =
                header.clientWidth - parseFloat(css.paddingLeft || "0") - parseFloat(css.paddingRight || "0");
            const step = header.clientWidth ? (phoneStep(header, content) ?? 2) : 2;
            const present: HeaderItemKey[] = [
                "find",
                ...Array.from(
                    header.querySelectorAll<HTMLElement>(".mj_HeaderControls [data-header-item]"),
                    (node) => node.dataset.headerItem as HeaderItemKey,
                ),
            ];
            const hidden = phoneHiddenItems(step, present);
            const focusedItem = focused?.closest<HTMLElement>("[data-header-item]")?.dataset.headerItem;
            if (focusedItem && hidden.includes(focusedItem as HeaderItemKey)) {
                // Keep focus through a passing layout. On confirmation, move it before React hides the control.
                if (!confirm) return;
                header.querySelector<HTMLElement>(".mj_HeaderOverflowTrigger")?.focus({ preventScroll: true });
            }
            next = { step, hidden };
        } else {
            next = fitDesktopRow(header, confirm || !focused ? undefined : { focused, previous: last?.hidden ?? [] });
            // A focused control that moved into ⋯ (in a confirmed fit) hands focus to ⋯.
            if (focused?.closest("[hidden]")) {
                header.querySelector<HTMLElement>(".mj_HeaderOverflowTrigger")?.focus({ preventScroll: true });
            }
        }
        // The fit only changes attributes; drop what it observed of its own work.
        mutations?.takeRecords();
        if (next) {
            const fit = next;
            last = fit;
            setFit((prev) => (sameFit(prev, fit) ? prev : fit));
        }
    };
    const schedule = (): void => {
        if (frame === undefined && active) frame = requestAnimationFrame(() => measure());
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
    observer?.observe(header);
    // The title's column too: a control that shows or hides by a style change elsewhere (Back
    // at the split/stack edge) changes it without changing the header's size or its children.
    const titleRow = header.querySelector(".mj_HeaderTitleRow");
    if (titleRow) observer?.observe(titleRow);
    // Content changes (a title, a field, an action that appears) without a size change.
    mutations = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(schedule);
    // A panel that opens or closes (`aria-expanded`) changes which items the row keeps.
    mutations?.observe(header, {
        childList: true,
        characterData: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-expanded"],
    });
    void document.fonts?.ready.then(schedule);
    document.fonts?.addEventListener?.("loadingdone", schedule);
    return () => {
        active = false;
        if (frame !== undefined) cancelAnimationFrame(frame);
        if (check !== undefined) cancelAnimationFrame(check);
        observer?.disconnect();
        mutations?.disconnect();
        document.fonts?.removeEventListener?.("loadingdone", schedule);
    };
}

// ---------- The meters ----------

/**
 * A Codex limit's window in minutes. The bridge has no separate window field: it writes the
 * window (`windowDurationMins`) into the line's suffix, "· N-hour", "· N-minute" or "· Weekly".
 * Undefined for any other line.
 */
export function codexWindowMinutes(line: { id?: string | null; label: string }): number | undefined {
    if (!line.id?.startsWith("codex:")) return;
    const suffix = /· (?:(\d+)-(hour|minute)|(Weekly))$/.exec(line.label);
    if (!suffix) return;
    if (suffix[3]) return 7 * 24 * 60;
    return Number(suffix[1]) * (suffix[2] === "hour" ? 60 : 1);
}

/** The general Codex bucket (`codex:codex:…`) before per-model buckets. */
const codexGeneralFirst = (a: { id?: string | null }, b: { id?: string | null }): number =>
    Number(!a.id?.startsWith("codex:codex:")) - Number(!b.id?.startsWith("codex:codex:"));

/** The row's word for each meter: "Context" over "5h", "Week" over the model's week, "Weekly". */
export function headerMeterWord(meter: { id?: string | null; label: string }): string | null {
    if (meter.id === "context") return "Context";
    if (meter.id === "session" || codexWindowMinutes(meter) === 300) return "5h";
    if (meter.id === "week_all") return "Week";
    if (codexWindowMinutes(meter) === 7 * 24 * 60 || /^codex:.*:secondary$/.test(meter.id ?? "")) return "Weekly";
    return null;
}

/**
 * The row's two meter columns, picked by id and window (never by label text):
 * - Claude: Context over the `session` (5-hour) window | `week_all` over the model's week
 *   (`week_<model>`, else the first per-model week).
 * - Codex: Context over the account's 300-minute window, when it has one | the weekly window
 *   (10080 minutes, else the general bucket's `secondary`) alone.
 * `limits` are the session's own lines first, then the box report's (Codex lines only come from
 * the box). CPU and RAM are never in the row.
 */
export function headerMeterColumns(
    meters: readonly UsageMeter[],
    boxLines: readonly BoxStatusLimitLine[],
    codex: boolean,
    model?: string | null,
): [UsageMeter[], UsageMeter[]] {
    const pool: UsageMeter[] = [...meters, ...(boxLines as UsageMeter[])].filter((line) => line.label.trim());
    const context = pool.find((line) => line.id === "context");
    let five: UsageMeter | undefined;
    let second: Array<UsageMeter | undefined>;
    if (codex) {
        const lines = pool.filter((line) => line.id?.startsWith("codex:")).sort(codexGeneralFirst);
        five = lines.find((line) => codexWindowMinutes(line) === 300);
        second = [
            lines.find((line) => codexWindowMinutes(line) === 7 * 24 * 60) ??
                lines.find((line) => line.id === "codex:codex:secondary"),
        ];
    } else {
        five = pool.find((line) => line.id === "session");
        const weeks = pool.filter((line) => line.id?.startsWith("week_") && line.id !== "week_all");
        const own = modelWeekId(
            model,
            weeks.map((line) => line.id!),
        );
        second = [pool.find((line) => line.id === "week_all"), weeks.find((line) => line.id === own) ?? weeks[0]];
    }
    const present = (column: Array<UsageMeter | undefined>): UsageMeter[] =>
        column.filter((line): line is UsageMeter => !!line);
    return [present([context, five]), present(second)];
}

/** The new header's owning-box name, including durable and roster fallbacks. */
export function headerBoxName(state: ClientState, conversation?: Conversation): string | undefined {
    return (
        state.agents.find((agent) => agent.device_id === conversation?.agent_device_id)?.name?.trim() ||
        state.agentDevices?.find((agent) => agent.device_id === conversation?.agent_device_id)?.name?.trim() ||
        conversation?.agent_device_name?.trim()
    );
}

/** The new Chats title, including the stable Coordinator and pin labels. */
export function headerChatTitle(state: ClientState, conversation: Conversation): string {
    return chatRowTitle(
        conversation,
        state.journalPins?.find((pin) => pin.convo_id === conversation.id && !pin.missing)?.label,
        conversation.id === state.coordinatorConvoId,
    );
}
