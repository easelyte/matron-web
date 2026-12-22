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
 *
 * The brief layout (`layout="brief"`, staged behind look.mission=next) sets the head in the bar
 * title role with the health and due marks, and leads the Overview with where the mission stands
 * (MissionBrief.tsx) in place of the Status card, and shows the Done so far timeline (milestones
 * and the closed decisions, which it loads on open) in place of the Milestones card. Beside it
 * (above it on a narrow page) the Waiting on you card answers the items that wait on the user, and
 * a pill footer opens the chats, decisions and About under it, the board, the project's files,
 * and Close mission…; the other cards are not drawn.
 */

import type { RenderItemThumbnail } from "../../tracker/ItemThumbnail";
import { snippetText } from "../../plain-text";
import { ScreenEmpty } from "../primitives/ScreenEmpty";
import React, { useEffect, useMemo, useRef, useState } from "react";

import {
    ChecklistIcon,
    ChevronLeftIcon,
    ChevronRightIcon,
    ClipboardIcon,
    CloseIcon,
    ConversationsIcon,
    DecisionsIcon,
    FileIcon,
    ImageFileIcon,
    KebabIcon,
    ProjectsIcon,
} from "../../icons";
import { MarkdownBody } from "../../markdown";
import type {
    MissionConversation,
    MissionDetail,
    Milestone,
    Project,
    TrackerItem,
    TrackerLinkHandler,
} from "../../types";
import { closedStatusLabel, missionLabel, statusByline } from "../../tracker/format";
import { DetailBack } from "../shell/BackHistory";
import { TrackerHeadArrows } from "../shell/HistoryArrows";
import { Card, MiniRow, NeedRow, NeedsYouPill, Switch } from "../page/parts";
import { PillButton, PopoverMenu, Sheet, type MenuItem } from "../primitives/primitives";
import {
    boardColumns,
    closeQuestion,
    conversationGroups,
    conversationTitle,
    convoDot,
    decidedItems,
    MILESTONE_STEP,
    shownMilestones,
    type MissionLayout,
    type MissionTab,
    type WaitingAsk,
} from "./model";
import {
    BriefFoot,
    BriefHeadMarks,
    BriefLead,
    DecisionList,
    DoneTimeline,
    WaitingCard,
    type FootPill,
} from "./MissionBrief";
import "../legacy-palette.pcss";
import "./mission.pcss";
import { shortAge } from "../page/parts";

/** A page of the mission's closed items, newest first; `cursor` null on the last page. */
export interface ClosedItemsPage {
    items: TrackerItem[];
    cursor: string | null;
}

export interface MissionScreenProps {
    sharedWith?: React.ReactNode;
    detail: MissionDetail;
    renderThumbnail?: RenderItemThumbnail;
    /** The project the mission is filed in, when known: the breadcrumb above the title. */
    project?: Pick<Project, "num" | "title"> | null;
    now: number;
    initialTab?: MissionTab;
    /** Today's cards, or the brief layout staged behind look.mission=next. */
    layout?: MissionLayout;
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
    /** Resolves to why it did not close, or null once closed. */
    onClose?: (summary: string) => Promise<string | null>;
    onCopyLink?: () => void;
    /** The board's Done column, a page at a time. */
    loadClosedItems?: (cursor: string | null) => Promise<ClosedItemsPage>;
    /** The brief's Waiting card: each waiting item's answers once read, and the ones being sent. */
    asks?: ReadonlyMap<number, WaitingAsk>;
    answering?: ReadonlySet<number>;
    onAnswer?: (ask: WaitingAsk, label: string) => void;
    /** The brief's Files pill: the files of the mission's project. Without it, no Files pill. */
    onOpenFiles?: () => void;
}

/** The brief's footer panels: what a pill opens under the footer. */
type FootPanel = "chats" | "decisions" | "about";

function ConvoRow({ convo, onOpen }: { convo: MissionConversation; onOpen: (id: string) => void }): React.ReactElement {
    const title = conversationTitle(convo);
    return (
        <button type="button" className="mn_ConvoRow" title="Open this chat" onClick={() => onOpen(convo.id)}>
            <span className={`mn_Dot mn_Dot_${convoDot(convo)}`} aria-hidden="true" />
            <span className="mn_ConvoRow_title">{title}</span>
            <span className="mn_ConvoRow_meta">{[convo.box, convo.state].filter(Boolean).join(" · ")}</span>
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
    const body = snippetText(milestone.body);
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

function CloseMissionSheet({
    openItems,
    onClose,
    onDone,
}: {
    openItems: number;
    onClose: (summary: string) => Promise<string | null>;
    onDone: () => void;
}): React.ReactElement {
    const [summary, setSummary] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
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
        setError(null);
        const failure = await onClose(text);
        if (!mounted.current) return;
        setBusy(false);
        if (failure === null) onDone();
        else setError(failure);
    };
    return (
        <Sheet
            confirmation
            busy={busy}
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
            {error ? (
                <p className="mn_SheetError" role="alert">
                    {error}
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
    const [selected, setSelected] = useState<string | null>(null);
    const projectId = targets.find((project) => project.id === selected && project.id !== currentProjectId)?.id;
    const move = async (): Promise<void> => {
        if (busy || !projectId) return;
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
            confirmation
            busy={busy}
            title="Move to project"
            onClose={onDone}
            footer={
                <>
                    <PillButton variant="outline" onClick={onDone} disabled={busy}>
                        Cancel
                    </PillButton>
                    <PillButton disabled={!projectId || busy} onClick={() => void move()}>
                        {busy ? "Moving…" : "Move"}
                    </PillButton>
                </>
            }
        >
            <div className="mn_Choices" role="group" aria-label="Projects">
                {targets
                    .filter((project) => project.id !== currentProjectId)
                    .map((project) => (
                        <button
                            key={project.id}
                            type="button"
                            aria-pressed={selected === project.id}
                            className="mn_Choice mn_MissionChoice"
                            disabled={busy}
                            onClick={() => setSelected(project.id)}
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
    renderThumbnail,
    done,
    cursor,
    loading,
    failed,
    load,
    showDone,
}: {
    detail: MissionDetail;
    renderThumbnail?: RenderItemThumbnail;
    now: number;
    onOpenItem: (num: number) => void;
    done: TrackerItem[] | null;
    cursor: string | null;
    loading: boolean;
    failed: boolean;
    load: (cursor: string | null) => Promise<void>;
    showDone: boolean;
}): React.ReactElement {
    const columns = useMemo(() => boardColumns(detail.items), [detail.items]);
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
                columns.needsYou.map((item) => (
                    <NeedRow
                        key={item.id}
                        item={item}
                        now={now}
                        onOpen={onOpenItem}
                        thumbnail={renderThumbnail?.(item)}
                    />
                )),
                columns.needsYou.length === 0,
            )}
            {column(
                "With the agent",
                columns.withAgent.map((item) => (
                    <MiniRow key={item.id} item={item} onOpen={onOpenItem} thumbnail={renderThumbnail?.(item)} />
                )),
                columns.withAgent.length === 0,
            )}
            {showDone
                ? column(
                      "Done",
                      (done ?? []).map((item) => (
                          <MiniRow
                              key={item.id}
                              item={item}
                              status={closedStatusLabel(item)}
                              onOpen={onOpenItem}
                              thumbnail={renderThumbnail?.(item)}
                          />
                      )),
                      done !== null && done.length === 0 && !cursor,
                      <>
                          {done === null && loading ? <p className="mn_Empty">Loading…</p> : null}
                          {failed ? <p className="mn_Empty">Couldn't load closed items.</p> : null}
                          {done?.length === 0 && cursor ? <p className="mn_Empty">None found yet.</p> : null}
                          {cursor || failed ? (
                              <button
                                  type="button"
                                  className="mn_TextButton"
                                  disabled={loading}
                                  onClick={() => void load(failed && done === null ? null : cursor)}
                              >
                                  {loading ? "Loading…" : failed ? "Try again" : "Show more"}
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
    layout = "cards",
    onBack,
    onOpenProject,
    onOpenItem,
    renderThumbnail,
    onOpenConversation,
    onJump,
    onTrackerLink,
    moveTargets = [],
    onMove,
    onClose,
    onCopyLink,
    loadClosedItems,
    sharedWith,
    asks,
    answering,
    onAnswer,
    onOpenFiles,
}: MissionScreenProps): React.ReactElement {
    const { mission } = detail;
    const [tab, setTab] = useState<MissionTab>(initialTab);
    const [inputsOnly, setInputsOnly] = useState(false);
    const [limit, setLimit] = useState(MILESTONE_STEP);
    const [sheet, setSheet] = useState<"close" | "move" | null>(null);
    const [panel, setPanel] = useState<FootPanel | null>(null);
    const menuTrigger = useRef<HTMLButtonElement>(null);
    const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);

    const [done, setDone] = useState<TrackerItem[] | null>(null);
    const [cursor, setCursor] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);
    const loadingRef = useRef(false);

    // Bumped when the brief drops its closed items to read them again: a read already in flight
    // then lands on nothing, and the effect below starts the fresh one once it settles.
    const generation = useRef(0);
    const load = async (from: string | null): Promise<void> => {
        if (!loadClosedItems || loadingRef.current) return;
        loadingRef.current = true;
        const started = generation.current;
        setLoading(true);
        setFailed(false);
        try {
            const page = await loadClosedItems(from);
            if (generation.current !== started) return;
            setDone((current) => [
                ...new Map([...(from ? (current ?? []) : []), ...page.items].map((item) => [item.id, item])).values(),
            ]);
            setCursor(page.cursor);
        } catch {
            if (generation.current === started) setFailed(true);
        } finally {
            loadingRef.current = false;
            setLoading(false);
        }
    };

    // MissionMount keys the screen by mission id; keep the scan across tab changes. The brief's
    // timeline shows the closed decisions, so it reads the first page on open.
    const brief = layout === "brief";
    useEffect(() => {
        if ((tab === "board" || brief) && done === null && !failed && !loading) void load(null);
    }, [tab, brief, done, failed, loading, loadClosedItems]);
    // An item that closes or reopens leaves or joins the open list, and any item change touches
    // the mission: the brief reads its closed decisions again, so the timeline does not keep a
    // stale snapshot.
    const openKey = `${mission.updated_at}|${detail.items.map((item) => `${item.id}:${item.state}`).join(",")}`;
    const seenOpenKey = useRef(openKey);
    useEffect(() => {
        if (!brief || seenOpenKey.current === openKey) return;
        seenOpenKey.current = openKey;
        generation.current += 1;
        setDone(null);
        setCursor(null);
        setFailed(false);
    }, [brief, openKey]);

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

    const chatRows = (
        <>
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
        </>
    );

    const chatsCard = (
        <Card title="Chats" count={detail.conversations.length} className="mn_ChatsCard">
            {chatRows}
        </Card>
    );

    const milestonesCard = (
        <Card
            title="Milestones"
            count={detail.milestones?.length || undefined}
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
                ) : undefined
            }
            className="mn_MilestonesCard"
        >
            {milestones.length === 0 ? <ScreenEmpty icon="flag">No milestones yet.</ScreenEmpty> : null}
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
        <Card
            title="Needs you"
            count={columns.needsYou.length || undefined}
            tone={columns.needsYou.length ? "need" : undefined}
            className="mn_NeedsCard"
        >
            {columns.needsYou.length === 0 ? <ScreenEmpty icon="okc">Nothing waiting.</ScreenEmpty> : null}
            {columns.needsYou.map((item) => (
                <NeedRow key={item.id} item={item} now={now} onOpen={onOpenItem} thumbnail={renderThumbnail?.(item)} />
            ))}
        </Card>
    );

    const tasksCard = (
        <Card title="Open tasks & decisions" count={columns.withAgent.length || undefined} className="mn_TasksCard">
            {columns.withAgent.length === 0 ? <ScreenEmpty icon="tasks">None.</ScreenEmpty> : null}
            {columns.withAgent.map((item) => (
                <MiniRow key={item.id} item={item} onOpen={onOpenItem} thumbnail={renderThumbnail?.(item)} />
            ))}
            {canClose || canMove ? (
                <div className="mn_CardActions">
                    {canClose ? (
                        <PillButton variant="outline" className="mn_PillButton_quiet" onClick={() => setSheet("close")}>
                            Close mission…
                        </PillButton>
                    ) : null}
                    {canMove ? (
                        <PillButton variant="outline" className="mn_PillButton_ghost" onClick={() => setSheet("move")}>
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

    const closedRead = {
        more: !!cursor,
        loading,
        failed,
        onMore: () => void load(failed && done === null ? null : cursor),
    };
    // The footer's counts: what the page holds. The decisions count waits for every closed page.
    const openDecisions = detail.items.filter((item) => item.kind === "decision" && item.state === "open");
    const decisionCount = done !== null && !cursor ? openDecisions.length + decidedItems(done).length : undefined;
    const panelId = (id: FootPanel): string => `mission-${mission.num}-${id}`;
    const toggle = (id: FootPanel) => (): void => setPanel((current) => (current === id ? null : id));
    const pills: FootPill[] = [
        {
            id: "chats",
            label: "Chats",
            icon: <ConversationsIcon aria-hidden="true" />,
            count: detail.conversations.length,
            expanded: panel === "chats",
            controls: panelId("chats"),
            onSelect: toggle("chats"),
        },
        {
            id: "items",
            label: "Items",
            icon: <ChecklistIcon aria-hidden="true" />,
            count: detail.items.length,
            onSelect: () => setTab("board"),
        },
        ...(onOpenFiles
            ? [{ id: "files", label: "Files", icon: <ImageFileIcon aria-hidden="true" />, onSelect: onOpenFiles }]
            : []),
        {
            id: "decisions",
            label: "Decisions",
            icon: <DecisionsIcon aria-hidden="true" />,
            count: decisionCount,
            expanded: panel === "decisions",
            controls: panelId("decisions"),
            onSelect: toggle("decisions"),
        },
        {
            id: "about",
            label: "About",
            icon: <FileIcon aria-hidden="true" />,
            expanded: panel === "about",
            controls: panelId("about"),
            onSelect: toggle("about"),
        },
    ];
    const panelTitle: Record<FootPanel, string> = {
        chats: "Chats",
        decisions: "Decisions",
        about: "About this mission",
    };
    const footPanel = panel ? (
        <section id={panelId(panel)} className="mn_BriefSection mn_FootPanel" aria-label={panelTitle[panel]}>
            <h2 className="mn_BriefH">
                <span className="mn_BriefH_title">{panelTitle[panel]}</span>
            </h2>
            {panel === "chats" ? chatRows : null}
            {panel === "decisions" ? (
                <DecisionList
                    open={openDecisions}
                    renderThumbnail={renderThumbnail}
                    closed={done}
                    decisions={closedRead}
                    now={now}
                    onOpenItem={onOpenItem}
                />
            ) : null}
            {panel === "about" ? (
                <>
                    {mission.body.trim() ? (
                        <div className="mn_Prose">{markdown(mission.body, `mission-${mission.num}`)}</div>
                    ) : (
                        <p className="mn_BriefEmpty">No description.</p>
                    )}
                    {sharedWith}
                </>
            ) : null}
        </section>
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
        <div
            className="mn_PageHost mn_MissionHost"
            data-closed={closed || undefined}
            data-crumb={project ? "" : undefined}
            data-layout={brief ? "brief" : undefined}
        >
            <div className="mn_Page">
                <div className="mn_PageHead">
                    <DetailBack className="mn_Back" onClick={onBack}>
                        <ChevronLeftIcon aria-hidden="true" />
                        <span className="mn_Back_label">Back</span>
                    </DetailBack>
                    {menuItems.length > 0 ? (
                        <button
                            type="button"
                            className="mn_IconButton"
                            ref={menuTrigger}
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
                    <TrackerHeadArrows />
                    <span className="mn_Break mn_Break_top" aria-hidden="true" />
                    {brief ? null : <span className="mn_Num mn_MissionNum">#{mission.num}</span>}
                    <div className="mn_Heading">
                        {project ? (
                            <button
                                type="button"
                                className="mn_ProjectChip mn_MissionCrumb"
                                title={project.title}
                                aria-label={`Open project ${project.title}`}
                                onClick={() => onOpenProject?.(project.num)}
                            >
                                <ProjectsIcon aria-hidden="true" />
                                <span>{project.title}</span>
                                <ChevronRightIcon className="mn_MissionCrumb_next" aria-hidden="true" />
                            </button>
                        ) : null}
                        {project ? <span className="mn_Break mn_Break_crumb" aria-hidden="true" /> : null}
                        <h1 className="mn_PageTitle">{missionLabel(mission)}</h1>
                    </div>
                    {brief ? <BriefHeadMarks mission={mission} /> : null}
                    {closed ? (
                        <span className="mn_StateTag">{handedTo ? `Handed to ${handedTo}` : "Closed"}</span>
                    ) : null}
                    {brief ? null : <NeedsYouPill count={columns.needsYou.length} />}
                    <span className="mn_Break mn_Break_tabs" aria-hidden="true" />
                    {tabs}
                </div>
                {tab === "board" ? (
                    <Board
                        detail={detail}
                        renderThumbnail={renderThumbnail}
                        now={now}
                        onOpenItem={onOpenItem}
                        done={done}
                        cursor={cursor}
                        loading={loading}
                        failed={failed}
                        load={load}
                        showDone={!!loadClosedItems}
                    />
                ) : brief ? (
                    <>
                        <BriefLead detail={detail} now={now} onTrackerLink={onTrackerLink} />
                        {closedCard}
                        <div className="mn_BriefCols">
                            <WaitingCard
                                items={columns.needsYou}
                                renderThumbnail={renderThumbnail}
                                asks={asks}
                                busy={answering}
                                onAnswer={onAnswer}
                                onOpenItem={onOpenItem}
                            />
                            <DoneTimeline
                                milestones={detail.milestones ?? []}
                                closed={done}
                                decisions={closedRead}
                                now={now}
                                onJump={onJump}
                                onOpenItem={onOpenItem}
                            />
                        </div>
                        <BriefFoot pills={pills} onClose={canClose ? () => setSheet("close") : undefined} />
                        {footPanel}
                    </>
                ) : (
                    <>
                        {closedCard}
                        {closed ? <ScreenEmpty icon="okc">Closed</ScreenEmpty> : statusCard}
                        {closed && !mission.close_summary && status ? statusCard : null}
                        <div className="mn_Cols">
                            <div className="mn_Col">
                                {chatsCard}
                                {milestonesCard}
                            </div>
                            <div className="mn_Col">
                                {needsCard}
                                {tasksCard}
                                {sharedWith}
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
                    onClose={(reason) => {
                        if (reason !== "outside") menuTrigger.current?.focus();
                        setMenuAt(null);
                    }}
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
