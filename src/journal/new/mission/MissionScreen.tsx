/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The mission page in the new look. Presentational: it takes the mission detail and reports taps;
 * MissionMount wires it to the client.
 *
 * Overview: the status card, then Chats (sessions on it now, and earlier), Milestones (with "Only
 * your inputs"), Needs you and Open tasks & decisions. Two columns once the page is wide enough
 * (a container query), else one column with Needs you first. Board: the mission's items in
 * columns by who has them, with the closed ones fetched when the board opens.
 *
 * The "…" menu and the tasks card offer Close mission… and Move to project…; both open a sheet.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";

import { ChevronLeftIcon, ClipboardIcon, CloseIcon, KebabIcon, ProjectsIcon } from "../../icons";
import { MarkdownBody } from "../../markdown";
import { displayRawTitle } from "../../SessionTag";
import type {
    MissionConversation,
    MissionDetail,
    MissionItemRef,
    Milestone,
    Project,
    TrackerItem,
    TrackerLinkHandler,
} from "../../types";
import { closedStatusLabel, missionLabel, statusByline } from "../../tracker/format";
import { KindGlyph, PillButton, PopoverMenu, Sheet, type MenuItem } from "../primitives/primitives";
import {
    boardColumns,
    closeQuestion,
    conversationGroups,
    convoDot,
    MILESTONE_STEP,
    shortAge,
    shownMilestones,
    type MissionTab,
} from "./model";
import "./mission.pcss";

/** A page of the mission's closed items, newest first; `cursor` null on the last page. */
export interface ClosedItemsPage {
    items: TrackerItem[];
    cursor: string | null;
}

export interface MissionScreenProps {
    detail: MissionDetail;
    /** The project the mission is filed in, when known: the first part of the meta line. */
    project?: Pick<Project, "num" | "title"> | null;
    now: number;
    initialTab?: MissionTab;
    onBack: () => void;
    onOpenProject?: (num: number) => void;
    onOpenItem: (num: number) => void;
    onOpenConversation: (id: string) => void;
    /** A milestone opens its conversation where it was posted. */
    onJump: (milestone: Milestone) => void;
    onTrackerLink?: TrackerLinkHandler;
    /** Open projects the mission could move to. Without any besides its own, no move. */
    moveTargets?: Project[];
    /** Resolves to why it did not move, or null once moved. */
    onMove?: (projectId: string) => Promise<string | null>;
    /** Resolves true once closed; a failure keeps the sheet and the typed summary. */
    onClose?: (summary: string) => Promise<boolean>;
    onCopyLink?: () => void;
    /** The board's Done column, a page at a time. */
    loadClosedItems?: (cursor: string | null) => Promise<ClosedItemsPage>;
}

function NeedsYouPill({ count }: { count: number }): React.ReactElement | null {
    if (count <= 0) return null;
    return <span className="mn_NeedPill">Needs you · {count}</span>;
}

function Card({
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

function ConvoRow({ convo, onOpen }: { convo: MissionConversation; onOpen: (id: string) => void }): React.ReactElement {
    const title = convo.auto_title?.trim()
        ? displayRawTitle(convo.auto_title)
        : convo.title
          ? displayRawTitle(convo.title)
          : convo.id;
    return (
        <button type="button" className="mn_ConvoRow" title="Open this chat" onClick={() => onOpen(convo.id)}>
            <span className={`mn_Dot mn_Dot_${convoDot(convo)}`} aria-hidden="true" />
            <span className="mn_ConvoRow_title">{title}</span>
            <span className="mn_ConvoRow_meta">{[convo.box, convo.state].filter(Boolean).join(" · ")}</span>
        </button>
    );
}

function NeedRow({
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

function MiniRow({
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

function MilestoneRow({
    milestone,
    now,
    onJump,
}: {
    milestone: Milestone;
    now: number;
    onJump: (milestone: Milestone) => void;
}): React.ReactElement {
    const body = milestone.body.replace(/\s*\n+\s*/g, " ").trim();
    const mine = milestone.kind === "user_input";
    return (
        <button
            type="button"
            className="mn_MilestoneRow"
            aria-label={`Milestone ${milestone.title || `#${milestone.num}`}${mine ? ", your input" : ""}, open its chat`}
            onClick={() => onJump(milestone)}
        >
            <span className={`mn_Dot mn_Dot_${mine ? "waiting" : "working"}`} aria-hidden="true" />
            <span className="mn_MilestoneRow_main">
                <span className="mn_MilestoneRow_title">{milestone.title || `#${milestone.num}`}</span>
                {body ? <span className="mn_MilestoneRow_body">{body}</span> : null}
            </span>
            <span className="mn_MilestoneRow_age">{shortAge(milestone.created_at, now)}</span>
        </button>
    );
}

function Switch({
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

function CloseMissionSheet({
    openItems,
    onClose,
    onDone,
}: {
    openItems: number;
    onClose: (summary: string) => Promise<boolean>;
    onDone: () => void;
}): React.ReactElement {
    const [summary, setSummary] = useState("");
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const mounted = useRef(true);
    useEffect(
        () => () => {
            mounted.current = false;
        },
        [],
    );
    const submit = async (): Promise<void> => {
        const text = summary.trim();
        if (!text || busy) return;
        setBusy(true);
        setFailed(false);
        const ok = await onClose(text);
        if (!mounted.current) return;
        setBusy(false);
        if (ok) onDone();
        else setFailed(true);
    };
    return (
        <Sheet
            title="Close mission"
            onClose={onDone}
            footer={
                <>
                    <PillButton variant="outline" onClick={onDone} disabled={busy}>
                        Cancel
                    </PillButton>
                    <PillButton
                        className="mn_PillButton_danger"
                        disabled={!summary.trim() || busy}
                        onClick={() => void submit()}
                    >
                        {busy ? "Closing…" : "Close mission"}
                    </PillButton>
                </>
            }
        >
            <label className="mn_Field">
                <span className="mn_Field_label">Summary</span>
                <textarea
                    className="mn_Field_input"
                    placeholder="How it went, what shipped, what is left"
                    value={summary}
                    disabled={busy}
                    onChange={(event) => setSummary(event.target.value)}
                />
            </label>
            {openItems > 0 ? <p className="mn_SheetNote">{closeQuestion(openItems)}</p> : null}
            {failed ? (
                <p className="mn_SheetError" role="alert">
                    Couldn't close the mission. Your summary is kept; try again.
                </p>
            ) : null}
        </Sheet>
    );
}

function MoveSheet({
    currentProjectId,
    targets,
    onMove,
    onDone,
}: {
    currentProjectId: string | null | undefined;
    targets: Project[];
    onMove: (projectId: string) => Promise<string | null>;
    onDone: () => void;
}): React.ReactElement {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const mounted = useRef(true);
    useEffect(
        () => () => {
            mounted.current = false;
        },
        [],
    );
    const move = async (projectId: string): Promise<void> => {
        if (busy) return;
        setBusy(true);
        setError(null);
        const failure = await onMove(projectId);
        if (!mounted.current) return;
        setBusy(false);
        if (failure) setError(failure);
        else onDone();
    };
    return (
        <Sheet
            title="Move to project"
            onClose={onDone}
            footer={
                <PillButton variant="outline" onClick={onDone}>
                    Cancel
                </PillButton>
            }
        >
            <div className="mn_Choices" role="list" aria-label="Projects">
                {targets
                    .filter((project) => project.id !== currentProjectId)
                    .map((project) => (
                        <button
                            key={project.id}
                            type="button"
                            role="listitem"
                            className="mn_Choice"
                            disabled={busy}
                            onClick={() => void move(project.id)}
                        >
                            <ProjectsIcon className="mn_Choice_icon" aria-hidden="true" />
                            <span className="mn_Choice_title">{project.title}</span>
                        </button>
                    ))}
            </div>
            {error ? (
                <p className="mn_SheetError" role="alert">
                    {error}
                </p>
            ) : null}
        </Sheet>
    );
}

function Board({
    detail,
    now,
    onOpenItem,
    loadClosedItems,
}: {
    detail: MissionDetail;
    now: number;
    onOpenItem: (num: number) => void;
    loadClosedItems?: (cursor: string | null) => Promise<ClosedItemsPage>;
}): React.ReactElement {
    const columns = useMemo(() => boardColumns(detail.items), [detail.items]);
    const [done, setDone] = useState<TrackerItem[] | null>(null);
    const [cursor, setCursor] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);
    const missionId = detail.mission.id;

    const load = async (from: string | null): Promise<void> => {
        if (!loadClosedItems) return;
        setLoading(true);
        setFailed(false);
        try {
            const page = await loadClosedItems(from);
            setDone((current) => [...(from ? (current ?? []) : []), ...page.items]);
            setCursor(page.cursor);
        } catch {
            setFailed(true);
        } finally {
            setLoading(false);
        }
    };

    // The Done column loads when the board opens, and again for another mission.
    useEffect(() => {
        setDone(null);
        setCursor(null);
        void load(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [missionId]);

    const column = (title: string, rows: React.ReactNode, empty: boolean, extra?: React.ReactNode) => (
        <Card title={title} className="mn_BoardColumn">
            {empty ? <p className="mn_Empty">Empty</p> : rows}
            {extra}
        </Card>
    );

    return (
        <div className="mn_Board">
            {column(
                "Needs you",
                columns.needsYou.map((item) => <NeedRow key={item.id} item={item} now={now} onOpen={onOpenItem} />),
                columns.needsYou.length === 0,
            )}
            {column(
                "With the agent",
                columns.withAgent.map((item) => <MiniRow key={item.id} item={item} onOpen={onOpenItem} />),
                columns.withAgent.length === 0,
            )}
            {loadClosedItems
                ? column(
                      "Done",
                      (done ?? []).map((item) => (
                          <MiniRow key={item.id} item={item} status={closedStatusLabel(item)} onOpen={onOpenItem} />
                      )),
                      done !== null && done.length === 0 && !cursor,
                      <>
                          {done === null && loading ? <p className="mn_Empty">Loading…</p> : null}
                          {failed ? <p className="mn_Empty">Couldn't load closed items.</p> : null}
                          {(cursor || failed) && !loading ? (
                              <button
                                  type="button"
                                  className="mn_TextButton"
                                  onClick={() => void load(failed && done === null ? null : cursor)}
                              >
                                  {failed ? "Try again" : "Show more"}
                              </button>
                          ) : null}
                      </>,
                  )
                : null}
        </div>
    );
}

export function MissionScreen({
    detail,
    project,
    now,
    initialTab = "overview",
    onBack,
    onOpenProject,
    onOpenItem,
    onOpenConversation,
    onJump,
    onTrackerLink,
    moveTargets = [],
    onMove,
    onClose,
    onCopyLink,
    loadClosedItems,
}: MissionScreenProps): React.ReactElement {
    const { mission } = detail;
    const [tab, setTab] = useState<MissionTab>(initialTab);
    const [inputsOnly, setInputsOnly] = useState(false);
    const [limit, setLimit] = useState(MILESTONE_STEP);
    const [sheet, setSheet] = useState<"close" | "move" | null>(null);
    const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);

    const closed = mission.state === "closed";
    const handedTo = closed ? mission.handed_over?.to?.trim() || null : null;
    const groups = useMemo(() => conversationGroups(detail.conversations), [detail.conversations]);
    const columns = useMemo(() => boardColumns(detail.items), [detail.items]);
    const milestones = useMemo(
        () => shownMilestones(detail.milestones ?? [], inputsOnly),
        [detail.milestones, inputsOnly],
    );
    const hasInputs = (detail.milestones ?? []).some((milestone) => milestone.kind === "user_input");
    const shown = milestones.slice(0, limit);
    const more = milestones.length - shown.length;
    const status = mission.status?.trim() ? mission.status : null;
    const byline = status
        ? statusByline(mission.status_updated_at, mission.status_by, now, mission.status_contributor)
        : null;
    const canMove = !closed && !!onMove && moveTargets.some((target) => target.id !== mission.project_id);
    const canClose = !closed && !!onClose;

    const menuItems: MenuItem[] = [
        ...(canClose
            ? [{ label: "Close mission…", destructive: true, icon: <CloseIcon />, onSelect: () => setSheet("close") }]
            : []),
        ...(canMove ? [{ label: "Move to project…", icon: <ProjectsIcon />, onSelect: () => setSheet("move") }] : []),
        ...(onCopyLink ? [{ label: "Copy link", icon: <ClipboardIcon />, onSelect: onCopyLink }] : []),
    ];

    const markdown = (text: string, label: string): React.ReactElement => (
        <MarkdownBody text={text} label={label} onTrackerLink={onTrackerLink} />
    );

    const statusCard = (
        <Card
            title="Status"
            trailing={byline ? <span className="mn_Card_by">{byline}</span> : undefined}
            className="mn_StatusCard"
        >
            <div className="mn_Prose">
                {status ? (
                    markdown(status, `mission-status-${mission.num}`)
                ) : (
                    <p className="mn_Empty">No status yet.</p>
                )}
            </div>
        </Card>
    );

    const closedCard =
        closed && mission.close_summary ? (
            <Card title="Closed" className="mn_ClosedCard">
                <div className="mn_Prose">{markdown(mission.close_summary, `mission-close-${mission.num}`)}</div>
                {mission.closed_over_open_items > 0 ? (
                    <p className="mn_Empty">
                        Closed over {mission.closed_over_open_items} open item
                        {mission.closed_over_open_items === 1 ? "" : "s"}.
                    </p>
                ) : null}
            </Card>
        ) : null;

    const chatsCard = (
        <Card title="Chats" count={detail.conversations.length} className="mn_ChatsCard">
            <h3 className="mn_Section">On it now</h3>
            {groups.now.length === 0 ? <p className="mn_Empty">No sessions on it now.</p> : null}
            {groups.now.map((convo) => (
                <ConvoRow key={convo.id} convo={convo} onOpen={onOpenConversation} />
            ))}
            {groups.earlier.length > 0 ? (
                <>
                    <h3 className="mn_Section">Earlier</h3>
                    {groups.earlier.map((convo) => (
                        <ConvoRow key={convo.id} convo={convo} onOpen={onOpenConversation} />
                    ))}
                </>
            ) : null}
        </Card>
    );

    const milestonesCard = (
        <Card
            title="Milestones"
            count={detail.milestones?.length ?? 0}
            trailing={
                hasInputs ? (
                    <Switch
                        checked={inputsOnly}
                        label="Only your inputs"
                        onChange={(value) => {
                            setInputsOnly(value);
                            setLimit(MILESTONE_STEP);
                        }}
                    />
                ) : undefined
            }
            className="mn_MilestonesCard"
        >
            {milestones.length === 0 ? <p className="mn_Empty">No milestones yet.</p> : null}
            {shown.map((milestone) => (
                <MilestoneRow key={milestone.id} milestone={milestone} now={now} onJump={onJump} />
            ))}
            {more > 0 ? (
                <button type="button" className="mn_TextButton" onClick={() => setLimit((n) => n + MILESTONE_STEP)}>
                    Show more ({more})
                </button>
            ) : limit > MILESTONE_STEP ? (
                <button type="button" className="mn_TextButton" onClick={() => setLimit(MILESTONE_STEP)}>
                    Show less
                </button>
            ) : null}
        </Card>
    );

    const needsCard = (
        <Card title="Needs you" count={columns.needsYou.length} tone="need" className="mn_NeedsCard">
            {columns.needsYou.length === 0 ? <p className="mn_Empty">Nothing waiting.</p> : null}
            {columns.needsYou.map((item) => (
                <NeedRow key={item.id} item={item} now={now} onOpen={onOpenItem} />
            ))}
        </Card>
    );

    const tasksCard = (
        <Card title="Open tasks & decisions" count={columns.withAgent.length || undefined} className="mn_TasksCard">
            {columns.withAgent.length === 0 ? <p className="mn_Empty">None.</p> : null}
            {columns.withAgent.map((item) => (
                <MiniRow key={item.id} item={item} onOpen={onOpenItem} />
            ))}
            {canClose || canMove ? (
                <div className="mn_CardActions">
                    {canClose ? (
                        <PillButton variant="outline" onClick={() => setSheet("close")}>
                            Close mission…
                        </PillButton>
                    ) : null}
                    {canMove ? (
                        <PillButton variant="outline" className="mn_PillButton_quiet" onClick={() => setSheet("move")}>
                            Move to project…
                        </PillButton>
                    ) : null}
                </div>
            ) : null}
        </Card>
    );

    const aboutCard = mission.body.trim() ? (
        <details className="mn_Card mn_Fold mn_AboutCard">
            <summary className="mn_Card_head mn_Fold_summary">
                <span className="mn_Card_title">About this mission</span>
            </summary>
            <div className="mn_Prose">{markdown(mission.body, `mission-${mission.num}`)}</div>
        </details>
    ) : null;

    const tabs = (
        <div className="mn_Seg" role="tablist" aria-label="Mission view">
            {(["overview", "board"] as const).map((id) => (
                <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={tab === id}
                    className={`mn_Seg_item${tab === id ? " mn_Seg_item_on" : ""}`}
                    onClick={() => setTab(id)}
                >
                    {id === "overview" ? "Overview" : "Board"}
                </button>
            ))}
        </div>
    );

    return (
        <div className="mn_MissionHost">
            <div className="mn_Mission">
                <div className="mn_MissionTop">
                    <button type="button" className="mn_Back" onClick={onBack}>
                        <ChevronLeftIcon aria-hidden="true" />
                        Back
                    </button>
                    <span className="mn_Spacer" />
                    {menuItems.length > 0 ? (
                        <button
                            type="button"
                            className="mn_IconButton"
                            aria-label="Mission actions"
                            aria-haspopup="menu"
                            onClick={(event) => {
                                const rect = event.currentTarget.getBoundingClientRect();
                                setMenuAt({ x: rect.left, y: rect.bottom });
                            }}
                        >
                            <KebabIcon />
                        </button>
                    ) : null}
                </div>
                <header className="mn_MissionHead">
                    <div className="mn_MissionMeta">
                        {project ? (
                            <button
                                type="button"
                                className="mn_ProjectChip"
                                title="Open project"
                                onClick={() => onOpenProject?.(project.num)}
                            >
                                <ProjectsIcon aria-hidden="true" />
                                <span>{project.title}</span>
                            </button>
                        ) : null}
                        {project ? (
                            <span className="mn_Sep" aria-hidden="true">
                                ·
                            </span>
                        ) : null}
                        <span className="mn_Num">#{mission.num}</span>
                        {closed ? (
                            <span className="mn_StateTag">{handedTo ? `Handed to ${handedTo}` : "Closed"}</span>
                        ) : null}
                        <span className="mn_Spacer" />
                        <NeedsYouPill count={columns.needsYou.length} />
                    </div>
                    <div className="mn_MissionTitleRow">
                        <h1 className="mn_MissionTitle">{missionLabel(mission)}</h1>
                        {tabs}
                    </div>
                </header>
                {tab === "board" ? (
                    <Board detail={detail} now={now} onOpenItem={onOpenItem} loadClosedItems={loadClosedItems} />
                ) : (
                    <>
                        {closedCard}
                        {statusCard}
                        <div className="mn_Cols">
                            <div className="mn_Col">
                                {chatsCard}
                                {milestonesCard}
                            </div>
                            <div className="mn_Col">
                                {needsCard}
                                {tasksCard}
                                {aboutCard}
                            </div>
                        </div>
                    </>
                )}
            </div>
            {menuAt ? (
                <PopoverMenu
                    at={menuAt}
                    label={`Mission #${mission.num}`}
                    items={menuItems}
                    onClose={() => setMenuAt(null)}
                />
            ) : null}
            {sheet === "close" && onClose ? (
                <CloseMissionSheet openItems={mission.open_items} onClose={onClose} onDone={() => setSheet(null)} />
            ) : null}
            {sheet === "move" && onMove ? (
                <MoveSheet
                    currentProjectId={mission.project_id}
                    targets={moveTargets}
                    onMove={onMove}
                    onDone={() => setSheet(null)}
                />
            ) : null}
        </div>
    );
}
