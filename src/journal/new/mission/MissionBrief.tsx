/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The mission brief shows the status, Claude's activity, the timeline, waiting questions and
 * footer. Styles live in brief.pcss. Timestamps update with the mission data.
 *
 * The timeline's rows are milestones and items, never system or bridge events, so the display
 * mode (Quiet, Standard, Developer) hides none of them.
 */

import React, { useMemo, useState } from "react";

import { MarkdownBody } from "../../markdown";
import { snippetText } from "../../plain-text";
import type { Milestone, MissionDetail, MissionItemRef, TrackerItem, TrackerLinkHandler } from "../../types";
import { Switch } from "../page/parts";
import { KindGlyph } from "../primitives/primitives";
import { claudeNow, decidedItems, decisionWords, doneRows, MILESTONE_STEP, type DoneRow } from "./model";
import { splitStatus, timelineWhen, withoutPrUrls } from "../page/brief-model";
import { BriefSection, PrLines } from "../page/brief";
import "./brief.pcss";
import { agentKindName } from "../../agent-name";

/** Where the mission stands: the lead, the paragraph under it, and what is being done now. */
export function BriefLead({
    detail,
    now,
    onTrackerLink,
    agentKind,
}: {
    detail: MissionDetail;
    now: number;
    onTrackerLink?: TrackerLinkHandler;
    /** A conversation's `agent_kind`, where the app knows it. */
    agentKind?: (conversationId: string) => string | null | undefined;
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
                        {agentKindName(line.convoId ? agentKind?.(line.convoId) : null)} now: {line.doing}
                        {line.since || line.updated ? " ·" : null}
                    </span>
                    {line.since ? (
                        <span>
                            {line.since}
                            {line.updated ? " ·" : null}
                        </span>
                    ) : null}
                    {line.updated ? <span>{line.updated}</span> : null}
                </p>
            ) : null}
        </section>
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
    onJump?: (milestone: Milestone) => void;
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
    const Line = (onJump ? "button" : "div") as "button";
    return (
        <li className="mn_DoneRow" data-kind={mine ? "input" : "milestone"}>
            <span className="mn_DoneRow_when">{when}</span>
            <span className="mn_DoneRow_node" aria-hidden="true" />
            <span className="mn_DoneRow_main">
                <Line
                    {...(onJump && {
                        type: "button",
                        "aria-label": `${title}${mine ? ", your input" : ""}, open its chat`,
                        onClick: () => onJump(milestone),
                    })}
                    className="mn_DoneRow_open"
                >
                    <span className="mn_DoneRow_title">{title}</span>
                    {body ? <span className="mn_DoneRow_sub">{body}</span> : null}
                </Line>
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
    sectionRef,
    milestones,
    closed,
    decisions,
    now,
    onJump,
    onOpenItem,
}: {
    sectionRef?: React.Ref<HTMLElement>;
    milestones: readonly Milestone[];
    /** The mission's closed items, when loaded: its decisions join the timeline. */
    closed: readonly TrackerItem[] | null;
    /** The closed items' read: more pages to fetch, in flight, or failed (with a retry). */
    decisions?: { more: boolean; loading: boolean; failed: boolean; onMore: () => void };
    now: number;
    onJump?: (milestone: Milestone) => void;
    onOpenItem: (num: number) => void;
}): React.ReactElement {
    const [inputsOnly, setInputsOnly] = useState(false);
    const [limit, setLimit] = useState(MILESTONE_STEP);
    const rows = useMemo(() => doneRows(milestones, closed ?? [], inputsOnly), [milestones, closed, inputsOnly]);
    const hasInputs = milestones.some((milestone) => milestone.kind === "user_input");
    const shown = rows.slice(0, limit);
    const more = rows.length - shown.length;
    return (
        <section
            ref={sectionRef}
            tabIndex={sectionRef ? -1 : undefined}
            className="mn_BriefSection mn_DoneSection"
            aria-label="Done so far"
        >
            <BriefSection
                title="Done so far"
                note={rows.some((row) => onJump || row.kind === "decision") ? "tap a line to open it" : null}
                trailing={
                    hasInputs || inputsOnly ? (
                        <Switch
                            checked={inputsOnly}
                            label="Only your inputs"
                            onChange={(value) => {
                                setInputsOnly(value);
                                setLimit(MILESTONE_STEP);
                            }}
                        />
                    ) : null
                }
            />
            {rows.length === 0 ? (
                <p className="mn_BriefEmpty">
                    {inputsOnly
                        ? "None of your inputs yet."
                        : closed === null && decisions && !decisions.failed
                          ? "Loading…"
                          : decisions?.failed
                            ? "No steps yet."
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

/** The decisions panel: open decisions first, then the closed ones loaded so far, newest first. */
export function DecisionList({
    open,
    closed,
    decisions,
    now,
    onOpenItem,
}: {
    open: readonly MissionItemRef[];
    /** The closed items loaded so far; null before the first page is in. */
    closed: readonly TrackerItem[] | null;
    /** The closed items' read: more pages to fetch, in flight, or failed (with a retry). */
    decisions?: { more: boolean; loading: boolean; failed: boolean; onMore: () => void };
    now: number;
    onOpenItem: (num: number) => void;
}): React.ReactElement {
    const decided = decidedItems(closed ?? []);
    const pending = closed === null && decisions && !decisions.failed;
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
                            </button>
                        </li>
                    );
                })}
            </ul>
            {read}
        </>
    );
}
