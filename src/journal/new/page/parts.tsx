/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Parts the new-look pages share (the mission page, the project page, Projects): the needs-you
 * pill, the card with its small-caps head, the needs-you and mini item rows, and the switch.
 * Styles in page.pcss.
 */

import React from "react";

import type { MissionItemRef } from "../../types";
import { KindGlyph } from "../primitives/primitives";
import "./page.pcss";

const stayOpen = (): void => undefined;

/**
 * A sheet's dismiss handler (its ✕, Esc and scrim) while a request it sent is in flight: none, so
 * the sheet stays up to show the outcome and the request cannot be sent twice.
 */
export function dismissUnlessBusy(busy: boolean, onDone: () => void): () => void {
    return busy ? stayOpen : onDone;
}

/** A compact age for a row's right edge: "now", "16m", "7h", "3d", "5w". */
export function shortAge(at: number | null | undefined, now: number): string {
    if (at == null || !Number.isFinite(at) || at <= 0) return "";
    const minutes = Math.max(0, Math.floor((now - at) / 60_000));
    if (minutes < 1) return "now";
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h`;
    const days = Math.floor(hours / 24);
    if (days < 14) return `${days}d`;
    return `${Math.floor(days / 7)}w`;
}

export function NeedsYouPill({ count }: { count: number }): React.ReactElement | null {
    if (count <= 0) return null;
    return <span className="mn_NeedPill">Needs you · {count}</span>;
}

export function Card({
    title,
    count,
    trailing,
    tone,
    className,
    children,
    label,
}: {
    title: string;
    count?: React.ReactNode;
    trailing?: React.ReactNode;
    tone?: "need";
    className?: string;
    children: React.ReactNode;
    label?: string;
}): React.ReactElement {
    return (
        <section
            className={`mn_Card${tone ? ` mn_Card_${tone}` : ""}${className ? ` ${className}` : ""}`}
            aria-label={label ?? title}
        >
            <h2 className="mn_Card_head">
                <span className="mn_Card_title">{title}</span>
                {count !== undefined && count !== null ? <span className="mn_Card_count">{count}</span> : null}
                {trailing ? <span className="mn_Card_trailing">{trailing}</span> : null}
            </h2>
            {children}
        </section>
    );
}

export function NeedRow({
    item,
    now,
    onOpen,
}: {
    item: MissionItemRef;
    now: number;
    onOpen: (num: number) => void;
}): React.ReactElement {
    return (
        <button type="button" className="mn_NeedRow" onClick={() => onOpen(item.num)}>
            <span className="mn_NeedRow_head">
                <KindGlyph kind={item.kind} />
                <span className="mn_Num">#{item.num}</span>
                <span className="mn_Spacer" />
                <span className="mn_NeedRow_age">{shortAge(item.updated_at, now)}</span>
            </span>
            <span className="mn_NeedRow_title">{item.title}</span>
        </button>
    );
}

export function MiniRow({
    item,
    status,
    onOpen,
}: {
    item: Pick<MissionItemRef, "num" | "kind" | "title">;
    status?: string;
    onOpen: (num: number) => void;
}): React.ReactElement {
    return (
        <button type="button" className="mn_MiniRow" onClick={() => onOpen(item.num)}>
            <KindGlyph kind={item.kind} />
            <span className="mn_MiniRow_text">
                <span className="mn_Num">#{item.num}</span> {item.title}
            </span>
            {status ? <span className="mn_MiniRow_status">{status}</span> : null}
        </button>
    );
}

export function Switch({
    checked,
    onChange,
    label,
}: {
    checked: boolean;
    onChange: (checked: boolean) => void;
    label: string;
}): React.ReactElement {
    return (
        <label className="mn_SwitchLabel">
            <button
                type="button"
                role="switch"
                aria-checked={checked}
                className={`mn_Switch${checked ? " mn_Switch_on" : ""}`}
                onClick={() => onChange(!checked)}
            />
            {label}
        </label>
    );
}
