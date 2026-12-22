/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The mission page's brief layout (look.mission=next): the parts MissionScreen draws in place of
 * the Status card. The head's health and due marks, then the lead (where the mission stands, the
 * status's first paragraph), the rest of the status, and the "Claude now" meta line; then the
 * Done so far timeline of milestones and closed decisions; the Waiting on you card and the pill
 * footer. Styles in brief.pcss; every value is fixed until the server pushes a change (no clocks
 * tick here).
 *
 * The timeline's rows are milestones and items, never system or bridge events, so the display
 * mode (Quiet, Standard, Developer) hides none of them.
 */

import type { RenderItemThumbnail } from "../../tracker/ItemThumbnail";
import React, { useMemo, useState } from "react";

import { BranchIcon } from "../../icons";
import { MarkdownBody } from "../../markdown";
import { snippetText } from "../../plain-text";
import type { Milestone, MissionDetail, MissionItemRef, TrackerItem, TrackerLinkHandler } from "../../types";
import { Switch } from "../page/parts";
import { KindGlyph, PillButton } from "../primitives/primitives";
import {
    claudeNow,
    decidedItems,
    decisionWords,
    doneRows,
    dueLabel,
    HEALTH_LABELS,
    MILESTONE_STEP,
    missionHealth,
    splitStatus,
    timelineWhen,
    withoutPrUrls,
    waitingAsk,
    type DoneRow,
    type PrLink,
    type WaitingAsk,
} from "./model";
import "./brief.pcss";

/** The head's quiet marks after the title: the health dot and the due date, each only when set. */
export function BriefHeadMarks({ mission }: { mission: MissionDetail["mission"] }): React.ReactElement | null {
    const health = missionHealth(mission);
    const due = dueLabel(mission.due);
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

/** Where the mission stands: the lead, the paragraph under it, and what Claude is doing now. */
export function BriefLead({
    detail,
    now,
    onTrackerLink,
}: {
    detail: MissionDetail;
    now: number;
    onTrackerLink?: TrackerLinkHandler;
}): React.ReactElement {
    const { mission } = detail;
    const status = splitStatus(mission.status);
    const line = claudeNow(detail, now);
    return (
        <section className="mn_BriefLead" aria-label="Where it stands">
            {status?.lead ? (
                <div className="mn_BriefLead_big">
                    <MarkdownBody
                        text={status.lead}
                        label={`mission-lead-${mission.num}`}
                        onTrackerLink={onTrackerLink}
                    />
                </div>
            ) : null}
            {status?.rest ? (
                <div className="mn_BriefLead_para">
                    <MarkdownBody
                        text={status.rest}
                        label={`mission-status-${mission.num}`}
                        onTrackerLink={onTrackerLink}
                    />
                </div>
            ) : null}
            {status ? null : <p className="mn_BriefLead_empty">No status yet.</p>}
            {line ? (
                <p className="mn_BriefNow" data-activity={line.activity}>
                    <span className="mn_BriefNow_doing">
                        <span className="mn_BriefNow_dot" aria-hidden="true" />
                        Claude now: {line.doing}
                    </span>
                    {line.since ? <span>· {line.since}</span> : null}
                    {line.updated ? <span>· {line.updated}</span> : null}
                </p>
            ) : null}
        </section>
    );
}

function PrLines({ prs }: { prs: readonly PrLink[] }): React.ReactElement | null {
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

function DoneRowView({
    row,
    now,
    onJump,
    onOpenItem,
}: {
    row: DoneRow;
    now: number;
    onJump: (milestone: Milestone) => void;
    onOpenItem: (num: number) => void;
}): React.ReactElement {
    const when = timelineWhen(row.at, now);
    if (row.kind === "decision") {
        const { title, by } = decisionWords(row.item);
        return (
            <li className="mn_DoneRow" data-kind="decision">
                <span className="mn_DoneRow_when">{when}</span>
                <span className="mn_DoneRow_node" aria-hidden="true" />
                <span className="mn_DoneRow_main">
                    <button type="button" className="mn_DoneRow_open" onClick={() => onOpenItem(row.item.num)}>
                        <span className="mn_DoneRow_decided">
                            <KindGlyph kind="decision" />
                            <span>{title}</span>
                        </span>
                        {by ? <span className="mn_DoneRow_sub">{by}</span> : null}
                    </button>
                    <PrLines prs={row.prs} />
                </span>
            </li>
        );
    }
    const { milestone } = row;
    const mine = milestone.kind === "user_input";
    const body = withoutPrUrls(snippetText(milestone.body));
    const title = milestone.title || `#${milestone.num}`;
    return (
        <li className="mn_DoneRow" data-kind={mine ? "input" : "milestone"}>
            <span className="mn_DoneRow_when">{when}</span>
            <span className="mn_DoneRow_node" aria-hidden="true" />
            <span className="mn_DoneRow_main">
                <button
                    type="button"
                    className="mn_DoneRow_open"
                    aria-label={`${title}${mine ? ", your input" : ""}, open its chat`}
                    onClick={() => onJump(milestone)}
                >
                    <span className="mn_DoneRow_title">{title}</span>
                    {body ? <span className="mn_DoneRow_sub">{body}</span> : null}
                </button>
                <PrLines prs={row.prs} />
            </span>
        </li>
    );
}

/**
 * Done so far: milestones and closed decisions on one line of time, newest first, five at a time.
 * A milestone opens its chat where it was posted; a decision opens its item. "Only your inputs"
 * keeps the user's own milestones.
 */
export function DoneTimeline({
    milestones,
    closed,
    decisions,
    now,
    onJump,
    onOpenItem,
}: {
    milestones: readonly Milestone[];
    /** The mission's closed items, when loaded: its decisions join the timeline. */
    closed: readonly TrackerItem[] | null;
    /** The closed items' read: more pages to fetch, in flight, or failed (with a retry). */
    decisions?: { more: boolean; loading: boolean; failed: boolean; onMore: () => void };
    now: number;
    onJump: (milestone: Milestone) => void;
    onOpenItem: (num: number) => void;
}): React.ReactElement {
    const [inputsOnly, setInputsOnly] = useState(false);
    const [limit, setLimit] = useState(MILESTONE_STEP);
    const rows = useMemo(() => doneRows(milestones, closed ?? [], inputsOnly), [milestones, closed, inputsOnly]);
    const hasInputs = milestones.some((milestone) => milestone.kind === "user_input");
    const shown = rows.slice(0, limit);
    const more = rows.length - shown.length;
    return (
        <section className="mn_BriefSection mn_DoneSection" aria-label="Done so far">
            <h2 className="mn_BriefH">
                <span className="mn_BriefH_title">Done so far</span>
                {rows.length ? <span className="mn_BriefH_note">tap a line to open it</span> : null}
                {hasInputs || inputsOnly ? (
                    <span className="mn_BriefH_trailing">
                        <Switch
                            checked={inputsOnly}
                            label="Only your inputs"
                            onChange={(value) => {
                                setInputsOnly(value);
                                setLimit(MILESTONE_STEP);
                            }}
                        />
                    </span>
                ) : null}
            </h2>
            {rows.length === 0 ? (
                <p className="mn_BriefEmpty">
                    {inputsOnly
                        ? "None of your inputs yet."
                        : closed === null && decisions && !decisions.failed
                          ? "Loading…"
                          : decisions?.failed
                            ? "No milestones yet."
                            : "Nothing done yet."}
                </p>
            ) : (
                <ol className="mn_DoneList">
                    {shown.map((row) => (
                        <DoneRowView
                            key={row.kind === "decision" ? row.item.id : row.milestone.id}
                            row={row}
                            now={now}
                            onJump={onJump}
                            onOpenItem={onOpenItem}
                        />
                    ))}
                </ol>
            )}
            {decisions && !inputsOnly && (decisions.failed || (decisions.more && more <= 0)) ? (
                <p className="mn_BriefEmpty mn_DoneDecisions" role={decisions.failed ? "alert" : undefined}>
                    {decisions.failed ? "Couldn't load the decisions. " : null}
                    <button
                        type="button"
                        className="mn_BriefMore"
                        disabled={decisions.loading}
                        onClick={decisions.onMore}
                    >
                        {decisions.loading ? "Loading…" : decisions.failed ? "Try again" : "Earlier decisions"}
                    </button>
                </p>
            ) : null}
            {more > 0 ? (
                <button type="button" className="mn_BriefMore" onClick={() => setLimit((n) => n + MILESTONE_STEP)}>
                    Show more ({more})
                </button>
            ) : limit > MILESTONE_STEP ? (
                <button type="button" className="mn_BriefMore" onClick={() => setLimit(MILESTONE_STEP)}>
                    Show less
                </button>
            ) : null}
        </section>
    );
}

/** The small four-point star before Claude's pick. */
function PickMark(): React.ReactElement {
    return (
        <svg className="mn_WaitAsk_mark" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M6 0.8 7.3 4.7 11.2 6 7.3 7.3 6 11.2 4.7 7.3 0.8 6 4.7 4.7Z" fill="currentColor" />
        </svg>
    );
}

/**
 * Waiting on you: the page's one card. Each open item that waits on the user, with the answers
 * its live set offers (Claude's pick filled), "Claude would pick X. Why" when Claude gave one,
 * and Reply (or Open, without answers here) to open the item. Nothing when nothing waits.
 */
export function WaitingCard({
    items,
    renderThumbnail,
    asks,
    busy,
    onAnswer,
    onOpenItem,
}: {
    items: readonly MissionItemRef[];
    renderThumbnail?: RenderItemThumbnail;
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
                {items.length > 1 ? <span className="mn_BriefH_note">{items.length}</span> : null}
            </h2>
            {items.map((ref) => {
                const ask = asks?.get(ref.num) ?? waitingAsk(ref, null, null);
                const options = onAnswer ? ask.options : [];
                const sending = busy?.has(ref.num) ?? false;
                return (
                    <div key={ref.id} className="mn_WaitAsk">
                        {ask.from && options.length ? <p className="mn_WaitAsk_from">{ask.from}</p> : null}
                        <div className="mn_WaitAsk_titleLine">
                            <p className="mn_WaitAsk_q">{options.length || !ask.from ? ask.title : ask.from}</p>
                            {renderThumbnail?.(ref)}
                        </div>
                        {ask.recommended && options.length ? (
                            <p className="mn_WaitAsk_rec">
                                <PickMark />
                                <span>
                                    Claude would pick <b>{ask.recommended}</b>.{ask.reason ? ` ${ask.reason}` : null}
                                </span>
                            </p>
                        ) : null}
                        <div className="mn_WaitAsk_acts">
                            {options.map((label) => (
                                <PillButton
                                    key={label}
                                    variant={label === ask.recommended ? "filled" : "outline"}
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
                    </div>
                );
            })}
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

/** The decisions panel: open decisions first, then the closed ones loaded so far, newest first. */
export function DecisionList({
    open,
    renderThumbnail,
    closed,
    decisions,
    now,
    onOpenItem,
}: {
    open: readonly MissionItemRef[];
    renderThumbnail?: RenderItemThumbnail;
    /** The closed items loaded so far; null before the first page is in. */
    closed: readonly TrackerItem[] | null;
    /** The closed items' read: more pages to fetch, in flight, or failed (with a retry). */
    decisions?: { more: boolean; loading: boolean; failed: boolean; onMore: () => void };
    now: number;
    onOpenItem: (num: number) => void;
}): React.ReactElement {
    const decided = decidedItems(closed ?? []);
    const pending = closed === null && !decisions?.failed;
    const read =
        decisions && (decisions.failed || decisions.more) ? (
            <p className="mn_BriefEmpty mn_DoneDecisions" role={decisions.failed ? "alert" : undefined}>
                {decisions.failed ? "Couldn't load the decisions. " : null}
                <button type="button" className="mn_BriefMore" disabled={decisions.loading} onClick={decisions.onMore}>
                    {decisions.loading ? "Loading…" : decisions.failed ? "Try again" : "Earlier decisions"}
                </button>
            </p>
        ) : null;
    if (open.length === 0 && decided.length === 0)
        return (
            <>
                {decisions?.failed ? null : (
                    <p className="mn_BriefEmpty">
                        {pending ? "Loading…" : decisions?.more ? "None so far." : "No decisions yet."}
                    </p>
                )}
                {read}
            </>
        );
    return (
        <>
            <ul className="mn_DecList">
                {open.map((item) => (
                    <li key={item.id}>
                        <button type="button" className="mn_DecList_row" onClick={() => onOpenItem(item.num)}>
                            <KindGlyph kind="decision" />
                            <span className="mn_DecList_title">{item.title}</span>
                            <span className="mn_DecList_meta">
                                {item.awaiting === "user" ? "waiting on you" : "open"}
                            </span>
                            {renderThumbnail?.(item)}
                        </button>
                    </li>
                ))}
                {decided.map((item) => {
                    const { title, by } = decisionWords(item);
                    return (
                        <li key={item.id}>
                            <button type="button" className="mn_DecList_row" onClick={() => onOpenItem(item.num)}>
                                <KindGlyph kind="decision" />
                                <span className="mn_DecList_title">{title}</span>
                                <span className="mn_DecList_meta">
                                    {[by, timelineWhen(item.closed_at ?? item.updated_at, now)]
                                        .filter(Boolean)
                                        .join(" · ")}
                                </span>
                                {renderThumbnail?.(item)}
                            </button>
                        </li>
                    );
                })}
            </ul>
            {read}
        </>
    );
}
