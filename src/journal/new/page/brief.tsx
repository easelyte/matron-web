/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { BranchIcon } from "../../icons";
import type { MissionItemRef, TrackerFacts } from "../../types";
import { PillButton } from "../primitives/primitives";
import { dueLabel, HEALTH_LABELS, missionHealth, type PrLink } from "./brief-model";
import { waitingAsk, type WaitingAsk } from "./waiting";
import "./brief.pcss";
import { YOUR_AGENT } from "../../agent-name";

/** The head's quiet marks after the title: the health dot and the due date, each only when set. */
export function BriefHeadMarks({ facts }: { facts: TrackerFacts }): React.ReactElement | null {
    const health = missionHealth(facts);
    const due = dueLabel(facts.due);
    if (!health && !due) return null;
    return (
        <span className="mn_BriefMarks">
            {health ? (
                <span className="mn_BriefHealth" data-health={health}>
                    <span className="mn_BriefHealth_dot" aria-hidden="true" />
                    {HEALTH_LABELS[health]}
                </span>
            ) : null}
            {due ? <span className="mn_BriefDue">{due}</span> : null}
        </span>
    );
}

export function BriefSection({
    title,
    note,
    trailing,
}: {
    title: string;
    note?: React.ReactNode;
    trailing?: React.ReactNode;
}): React.ReactElement {
    return (
        <h2 className="mn_BriefH">
            <span className="mn_BriefH_title">{title}</span>
            {note ? <span className="mn_BriefH_note">{note}</span> : null}
            {trailing ? <span className="mn_BriefH_trailing">{trailing}</span> : null}
        </h2>
    );
}

export function PrLines({ prs }: { prs: readonly PrLink[] }): React.ReactElement | null {
    if (prs.length === 0) return null;
    return (
        <span className="mn_DoneRow_proof">
            {prs.map((pr) => (
                <a key={pr.url} className="mn_DonePr" href={pr.url} target="_blank" rel="noreferrer noopener">
                    <BranchIcon aria-hidden="true" />
                    <span className="mn_DonePr_num">PR #{pr.num}</span>
                    <span className="mn_DonePr_repo">{pr.repo}</span>
                </a>
            ))}
        </span>
    );
}

/** The small four-point star before the agent's pick. */
function PickMark(): React.ReactElement {
    return (
        <svg className="mn_WaitAsk_mark" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M6 0.8 7.3 4.7 11.2 6 7.3 7.3 6 11.2 4.7 7.3 0.8 6 4.7 4.7Z" fill="currentColor" />
        </svg>
    );
}

/**
 * Waiting on you: the page's one card. Each open item that waits on the user, with the answers
 * its live set offers (the agent's pick filled), "Your agent would pick X. Why" when the agent gave one,
 * and Reply (or Open, without answers here) to open the item. Nothing when nothing waits.
 */
export function WaitingCard<T extends MissionItemRef>({
    items,
    asks,
    count = items.length,
    context,
    children,
    busy,
    onAnswer,
    onOpenItem,
}: {
    items: readonly T[];
    count?: number;
    context?: (ref: T) => React.ReactNode;
    children?: React.ReactNode;
    /** Each item's ask once its item and thread are read; an item not in yet shows its title alone. */
    asks?: ReadonlyMap<number, WaitingAsk>;
    /** Items whose answer is being sent: their buttons wait. */
    busy?: ReadonlySet<number>;
    onAnswer?: (ask: WaitingAsk, label: string) => void;
    onOpenItem: (num: number) => void;
}): React.ReactElement | null {
    if (items.length === 0) return null;
    return (
        <section className="mn_BriefSection mn_WaitCard" aria-label="Waiting on you">
            <h2 className="mn_BriefH">
                <span className="mn_WaitCard_dot" aria-hidden="true" />
                <span className="mn_BriefH_title">Waiting on you</span>
                {count > 1 ? <span className="mn_BriefH_note">{count}</span> : null}
            </h2>
            {items.map((ref) => {
                const ask = asks?.get(ref.num) ?? waitingAsk(ref, null, null);
                const options = onAnswer ? ask.options : [];
                const sending = busy?.has(ref.num) ?? false;
                const label = context?.(ref);
                return (
                    <div key={ref.id} className="mn_WaitAsk">
                        {label ? <p className="mn_WaitAsk_from">{label}</p> : null}
                        {ask.from && options.length ? <p className="mn_WaitAsk_from">{ask.from}</p> : null}
                        <p className="mn_WaitAsk_q">{options.length || !ask.from ? ask.title : ask.from}</p>
                        {ask.recommended && options.length ? (
                            <p className="mn_WaitAsk_rec">
                                <PickMark />
                                <span>
                                    {ask.by ?? YOUR_AGENT} would pick <b>{ask.recommended}</b>.
                                    {ask.reason ? ` ${ask.reason}` : null}
                                </span>
                            </p>
                        ) : null}
                        <div className="mn_WaitAsk_acts">
                            {options.map((label) => (
                                <PillButton
                                    key={label}
                                    className={ask.notice ? undefined : "mn_PillButton_answer"}
                                    variant={
                                        ask.notice ? "filled" : label === ask.recommended ? "recommended" : "outline"
                                    }
                                    disabled={sending}
                                    onClick={() => onAnswer?.(ask, label)}
                                >
                                    {label}
                                </PillButton>
                            ))}
                            <button
                                type="button"
                                className="mn_WaitAsk_reply"
                                aria-label={`${options.length ? "Reply to" : "Open"} ${ask.title}`}
                                onClick={() => onOpenItem(ref.num)}
                            >
                                {options.length ? "Reply" : "Open"}
                            </button>
                        </div>
                        {sending && (
                            <p className="mn_WaitAsk_from" role="status">
                                Sending…
                            </p>
                        )}
                    </div>
                );
            })}
            {children}
        </section>
    );
}

/** A footer pill: what it opens, its label and count, and whether its panel is open. */
export interface FootPill {
    id: string;
    label: string;
    icon: React.ReactNode;
    count?: number;
    /** A panel under the footer (set for those that open one): open or not. */
    expanded?: boolean;
    controls?: string;
    onSelect: () => void;
}

/** Everything here: quiet pills to the mission's chats, items, files, decisions and about, and
 *  Close mission… quiet on the right. */
export function BriefFoot({
    pills,
    onClose,
}: {
    pills: readonly FootPill[];
    onClose?: () => void;
}): React.ReactElement {
    return (
        <nav className="mn_BriefFoot" aria-label="Everything here">
            {pills.map((pill) => (
                <button
                    key={pill.id}
                    type="button"
                    className="mn_BriefFoot_pill"
                    data-pill={pill.id}
                    aria-expanded={pill.expanded}
                    aria-controls={pill.expanded ? pill.controls : undefined}
                    onClick={pill.onSelect}
                >
                    {pill.icon}
                    <span>{pill.label}</span>
                    {pill.count !== undefined ? <span className="mn_BriefFoot_count">{pill.count}</span> : null}
                </button>
            ))}
            {onClose ? (
                <>
                    <span className="mn_BriefFoot_gap" aria-hidden="true" />
                    <button type="button" className="mn_BriefFoot_close" onClick={onClose}>
                        Close mission…
                    </button>
                </>
            ) : null}
        </nav>
    );
}
