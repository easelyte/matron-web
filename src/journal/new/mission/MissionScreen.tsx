/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The mission page in the new look. Presentational: it takes the mission detail and reports taps;
 * MissionMount wires it to the client.
 *
 * The overview shows the status, waiting questions and timeline. The footer opens the board,
 * chats, files, decisions and About. The board keeps its closed items across tab changes.
 */

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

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
    PersonCheckIcon,
    ShieldXIcon,
} from "../../icons";
import type { MatronJournalClient } from "../../client";
import { MissionFiles } from "./MissionFiles";
import { MarkdownBody } from "../../markdown";
import { filingNotice, filingShare } from "../sharing/filing";
import { FilingWarning } from "../sharing/FilingWarning";
import type { FilingShare, Mission, ProjectRecipient } from "../../types";
import type {
    MissionConversation,
    MissionDetail,
    Milestone,
    Project,
    TrackerItem,
    TrackerLinkHandler,
} from "../../types";
import { closedStatusLabel, missionLabel } from "../../tracker/format";
import { DetailBack } from "../shell/BackHistory";
import { TrackerHeadArrows } from "../shell/HistoryArrows";
import { Card, MiniRow, NeedRow } from "../page/parts";
import { PillButton, PopoverMenu, Sheet, type MenuItem } from "../primitives/primitives";
import {
    boardColumns,
    closeQuestion,
    conversationGroups,
    conversationTitle,
    convoDot,
    decidedItems,
    type MissionTab,
} from "./model";
import { BriefHeadMarks } from "../page/brief";
import { FactsSheet, type SaveFacts } from "../page/FactsSheet";
import { MissionTrack } from "./MissionTrack";
import { BriefLead, DecisionList, DoneTimeline } from "./MissionBrief";
import { BriefFoot, WaitingCard, type FootPill } from "../page/brief";
import type { WaitingAsk } from "../page/waiting";
import "../legacy-palette.pcss";
import "./mission.pcss";

/** A page of the mission's closed items, newest first; `cursor` null on the last page. */
export interface ClosedItemsPage {
    items: TrackerItem[];
    cursor: string | null;
}

export interface MissionScreenProps {
    sharedWith?: React.ReactNode;
    sharedAccess?: React.ReactNode;
    detail: MissionDetail;
    /** The project the mission is filed in, when known: the breadcrumb above the title. */
    project?: Pick<Project, "num" | "title"> | null;
    now: number;
    initialTab?: MissionTab;
    onTab?: (tab: MissionTab) => void;
    returnToItem?: number;
    onBack: () => void;
    onOpenProject?: (num: number) => void;
    onOpenItem: (num: number, closedId?: string) => void;
    onOpenConversation: (id: string) => void;
    /** A milestone opens its conversation where it was posted. */
    onJump?: (milestone: Milestone) => void;
    onTrackerLink?: TrackerLinkHandler;
    /** Open projects the mission could move to. Without any besides its own, no move. */
    moveTargets?: Project[];
    projectRecipients?: ProjectRecipient[];
    onKeepOut?: (keptOut: boolean, share?: FilingShare) => Promise<string | null>;
    /** Resolves to why it did not move, or null once moved. */
    onEditFacts?: SaveFacts;
    onRefreshProjects?: () => void;
    onMove?: (projectId: string, share?: FilingShare) => Promise<string | null>;
    /** Resolves to why it did not close, or null once closed. */
    onClose?: (summary: string) => Promise<string | null>;
    onCopyLink?: () => void;
    /** The board's Done column, a page at a time. */
    loadClosedItems?: (cursor: string | null) => Promise<ClosedItemsPage>;
    sharedDone?: ClosedItems;
    /** The brief's Waiting card: each waiting item's answers once read, and the ones being sent. */
    asks?: ReadonlyMap<number, WaitingAsk>;
    answering?: ReadonlySet<number>;
    onAnswer?: (ask: WaitingAsk, label: string) => void;
    documents?: React.ReactNode;
    filesClient?: MatronJournalClient;
    /** Older journals send Files to the project. */
    onOpenFiles?: () => void;
}

/** The brief's footer panels: what a pill opens under the footer. */
type FootPanel = "chats" | "decisions" | "about" | "files";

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

function IncludeMissionSheet({
    recipients,
    onInclude,
    onDone,
}: {
    recipients?: ProjectRecipient[];
    onInclude: (share: FilingShare) => Promise<string | null>;
    onDone: () => void;
}): React.ReactElement {
    const [conflict, setConflict] = useState<ProjectRecipient[]>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const rows = conflict ?? recipients;
    const include = async () => {
        setBusy(true);
        setError(null);
        const failure = await onInclude(filingShare(rows, setConflict));
        if (failure === null) onDone();
        else {
            setError(failure);
            setBusy(false);
        }
    };
    return (
        <Sheet
            confirmation
            busy={busy}
            title="Include in project sharing?"
            onClose={onDone}
            footer={
                <>
                    <PillButton variant="outline" onClick={onDone} disabled={busy}>
                        Cancel
                    </PillButton>
                    <PillButton onClick={() => void include()} disabled={busy}>
                        {busy ? "Including…" : "Include"}
                    </PillButton>
                </>
            }
        >
            <FilingWarning
                notice={
                    rows?.length || conflict
                        ? filingNotice(rows, undefined, true)
                        : "People with access to this project may see this mission and its shareable content."
                }
                note
            />
            {error && (
                <p className="mn_SheetError" role="alert">
                    {error}
                </p>
            )}
        </Sheet>
    );
}

function MoveSheet({
    currentProjectId,
    mission,
    targets,
    onMove,
    onDone,
}: {
    currentProjectId: string | null | undefined;
    mission: Mission;
    targets: Project[];
    onMove: (projectId: string, share?: FilingShare) => Promise<string | null>;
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
    const target = targets.find((project) => project.id === selected && project.id !== currentProjectId);
    const projectId = target?.id;
    const [conflict, setConflict] = useState<ProjectRecipient[]>();
    const rows = conflict ?? target?.shared_with;
    const notice = filingNotice(rows, mission, !!conflict);
    const move = async (): Promise<void> => {
        if (busy || !projectId) return;
        setBusy(true);
        setError(null);
        const failure = await onMove(projectId, filingShare(rows, setConflict, conflict ? undefined : mission));
        if (!mounted.current) return;
        setBusy(false);
        if (failure === null) onDone();
        else setError(failure);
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
                            onClick={() => {
                                setSelected(project.id);
                                setConflict(undefined);
                            }}
                        >
                            <ProjectsIcon className="mn_Choice_icon" aria-hidden="true" />
                            <span className="mn_Choice_title">{project.title}</span>
                        </button>
                    ))}
            </div>
            <FilingWarning notice={notice} note />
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
    done,
    cursor,
    loading,
    failed,
    load,
    showDone,
}: {
    detail: MissionDetail;
    now: number;
    onOpenItem: (num: number, closedId?: string) => void;
    done: TrackerItem[] | null;
    cursor: string | null;
    loading: boolean;
    failed: boolean;
    load: (cursor: string | null) => Promise<void>;
    showDone: boolean;
}): React.ReactElement {
    const columns = useMemo(() => boardColumns(detail.items), [detail.items]);
    // On a shared mission, what waits on its owner stands where the reader's own "Needs you" would.
    const owner = columns.withAgent.find((item) => item.waiting_for)?.waiting_for;
    const withAgent = columns.withAgent.filter((item) => !item.waiting_for);
    const column = (title: string, rows: React.ReactNode, empty: boolean, extra?: React.ReactNode) => (
        <Card title={title} className="mn_BoardColumn">
            {empty ? <p className="mn_Empty">Empty</p> : rows}
            {extra}
        </Card>
    );

    return (
        <div className="mn_Board">
            {owner
                ? column(
                      `Waiting for ${owner}`,
                      columns.withAgent
                          .filter((item) => item.waiting_for)
                          .map((item) => <MiniRow key={item.id} item={item} onOpen={onOpenItem} />),
                      false,
                  )
                : column(
                      "Needs you",
                      columns.needsYou.map((item) => (
                          <NeedRow key={item.id} item={item} now={now} onOpen={onOpenItem} />
                      )),
                      columns.needsYou.length === 0,
                  )}
            {column(
                "With the agent",
                withAgent.map((item) => <MiniRow key={item.id} item={item} onOpen={onOpenItem} />),
                withAgent.length === 0,
            )}
            {showDone
                ? column(
                      "Done",
                      (done ?? []).map((item) => (
                          <MiniRow
                              key={item.id}
                              item={item}
                              status={closedStatusLabel(item)}
                              onOpen={(num) => onOpenItem(num, item.id)}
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

type ClosedItems = {
    done: TrackerItem[] | null;
    cursor: string | null;
    loading: boolean;
    failed: boolean;
    load: (cursor: string | null) => Promise<void>;
};

export function useClosedItems(
    readPage: MissionScreenProps["loadClosedItems"],
    active: boolean,
    openKey?: string,
    refreshKey = 0,
): ClosedItems {
    const [done, setDone] = useState<TrackerItem[] | null>(null);
    const [cursor, setCursor] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);
    const generation = useRef(0);
    const pages = useRef(0);
    const seenRefresh = useRef(refreshKey);
    const loadingRef = useRef(false);

    const load = async (from: string | null, count = 1): Promise<boolean> => {
        if (!readPage || loadingRef.current) return false;
        loadingRef.current = true;
        const started = generation.current;
        setLoading(true);
        setFailed(false);
        try {
            let page = await readPage(from);
            const items = [...page.items];
            let loaded = 1;
            // Replay the loaded pages with fresh cursors when an item changes columns.
            while (loaded < count && page.cursor && generation.current === started) {
                page = await readPage(page.cursor);
                items.push(...page.items);
                loaded++;
            }
            if (generation.current !== started) return false;
            setDone((current) => [
                ...new Map([...(from ? (current ?? []) : []), ...items].map((item) => [item.id, item])).values(),
            ]);
            setCursor(page.cursor);
            pages.current = (from ? pages.current : 0) + loaded;
            return true;
        } catch {
            if (generation.current === started) setFailed(true);
            return false;
        } finally {
            loadingRef.current = false;
            setLoading(false);
        }
    };
    const refresh = async (): Promise<void> => {
        const version = refreshKey;
        if (pages.current === 0 || (await load(null, pages.current))) seenRefresh.current = version;
    };
    useEffect(() => {
        if (!active || failed || loading) return;
        if (seenRefresh.current !== refreshKey && pages.current > 0) void refresh();
        else if (done === null) {
            seenRefresh.current = refreshKey;
            void load(null);
        }
    }, [active, done, failed, loading, readPage, refreshKey]);

    const seenOpenKey = useRef(openKey);
    useEffect(() => {
        if (seenOpenKey.current === openKey) return;
        seenOpenKey.current = openKey;
        generation.current++;
        pages.current = 0;
        setDone(null);
        setCursor(null);
        setFailed(false);
    }, [openKey]);

    return {
        done,
        cursor,
        loading,
        failed,
        load: async (from) => {
            if (seenRefresh.current !== refreshKey && pages.current > 0) await refresh();
            else await load(from);
        },
    };
}

export function MissionScreen({
    detail,
    project,
    now,
    initialTab = "overview",
    onTab,
    returnToItem,
    onBack,
    onOpenProject,
    onOpenItem,
    onOpenConversation,
    onJump,
    onTrackerLink,
    moveTargets = [],
    projectRecipients,
    onKeepOut,
    onMove,
    onRefreshProjects,
    onEditFacts,
    onClose,
    onCopyLink,
    loadClosedItems,
    sharedDone,
    sharedWith,
    sharedAccess,
    asks,
    answering,
    onAnswer,
    onOpenFiles,
    filesClient,
    documents,
}: MissionScreenProps): React.ReactElement {
    const { mission } = detail;
    const [tab, setTab] = useState<MissionTab>(initialTab);
    const selectTab = (next: MissionTab): void => {
        setTab(next);
        onTab?.(next);
    };
    const host = useRef<HTMLDivElement>(null);
    const [sheet, setSheet] = useState<"close" | "move" | "facts" | "include" | null>(null);
    const [panel, setPanel] = useState<FootPanel | null>(null);
    const [fileCount, setFileCount] = useState<number | null>();
    const menuTrigger = useRef<HTMLButtonElement>(null);
    const timeline = useRef<HTMLElement>(null);
    const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);

    const openKey = `${mission.updated_at}|${detail.items.map((item) => `${item.id}:${item.state}`).join(",")}`;
    const localDone = useClosedItems(loadClosedItems, !sharedAccess || tab === "board", openKey);
    const { done, cursor, loading, failed, load } = sharedDone ?? localDone;
    useLayoutEffect(() => {
        if (returnToItem === undefined || !host.current) return;
        const heading = host.current.querySelector<HTMLElement>("h1");
        if (document.activeElement !== document.body && document.activeElement !== heading) return;
        const row = host.current.querySelector<HTMLElement>(`[data-mission-item="${returnToItem}"]`);
        (row ?? heading)?.focus({ preventScroll: true });
    }, [returnToItem, detail.items, done]);

    const closed = mission.state === "closed";
    const handedTo = closed ? mission.handed_over?.to?.trim() || null : null;
    const groups = useMemo(() => conversationGroups(detail.conversations), [detail.conversations]);
    const columns = useMemo(() => boardColumns(detail.items), [detail.items]);
    const canMove = !closed && !!onMove && moveTargets.some((target) => target.id !== mission.project_id);
    const canClose = !closed && !!onClose;

    const menuItems: MenuItem[] = [
        ...(!closed && onEditFacts && "health" in mission
            ? [{ label: "Health and due date…", onSelect: () => setSheet("facts") }]
            : []),
        ...(canMove
            ? [
                  {
                      label: "Move to project…",
                      icon: <ProjectsIcon />,
                      onSelect: () => {
                          onRefreshProjects?.();
                          setSheet("move");
                      },
                  },
              ]
            : []),
        ...(onKeepOut
            ? [
                  {
                      label: mission.kept_out ? "Include in project sharing" : "Keep out of sharing",
                      icon: mission.kept_out ? <PersonCheckIcon /> : <ShieldXIcon />,
                      onSelect: () => {
                          if (mission.kept_out) {
                              onRefreshProjects?.();
                              setSheet("include");
                          } else void onKeepOut(true);
                      },
                  },
              ]
            : []),
        ...(onCopyLink ? [{ label: "Copy link", icon: <ClipboardIcon />, onSelect: onCopyLink }] : []),
        ...(canClose
            ? [
                  {
                      label: "Close mission…",
                      destructive: true,
                      separated: true,
                      icon: <CloseIcon />,
                      onSelect: () => setSheet("close"),
                  },
              ]
            : []),
    ];

    const markdown = (text: string, label: string): React.ReactElement => (
        <MarkdownBody text={text} label={label} onTrackerLink={onTrackerLink} />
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

    const closedRead =
        loadClosedItems && !sharedAccess
            ? {
                  more: !!cursor,
                  loading,
                  failed,
                  onMore: () => void load(failed && done === null ? null : cursor),
              }
            : undefined;
    // The footer's counts: what the page holds. The decisions count waits for every closed page.
    const openDecisions = detail.items.filter((item) => item.kind === "decision" && item.state === "open");
    const decisionCount =
        !sharedAccess && done !== null && !cursor ? openDecisions.length + decidedItems(done).length : undefined;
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
            onSelect: () => selectTab("board"),
        },
        ...(filesClient && fileCount !== null
            ? [
                  {
                      id: "files",
                      label: "Files",
                      icon: <ImageFileIcon aria-hidden="true" />,
                      count: fileCount,
                      expanded: panel === "files",
                      controls: panelId("files"),
                      onSelect: toggle("files"),
                  },
              ]
            : onOpenFiles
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
        files: "Files",
        chats: "Chats",
        decisions: "Decisions",
        about: "About this mission",
    };
    const footPanel = panel ? (
        <section id={panelId(panel)} className="mn_BriefSection mn_FootPanel" aria-label={panelTitle[panel]}>
            <h2 className="mn_BriefH">
                <span className="mn_BriefH_title">{panelTitle[panel]}</span>
            </h2>
            {panel === "files" && filesClient && (
                <MissionFiles
                    client={filesClient}
                    id={mission.id}
                    now={now}
                    onOpenItem={onOpenItem}
                    onTotal={setFileCount}
                    onUnsupported={() => {
                        setFileCount(null);
                        setPanel(null);
                        onOpenFiles?.();
                    }}
                />
            )}
            {panel === "chats" ? chatRows : null}
            {panel === "decisions" ? (
                <DecisionList
                    open={openDecisions}
                    closed={sharedAccess ? null : done}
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
                    onClick={() => selectTab(id)}
                >
                    {id === "overview" ? "Overview" : "Board"}
                </button>
            ))}
        </div>
    );

    return (
        <div
            ref={host}
            className="mn_PageHost mn_MissionHost"
            data-closed={closed || undefined}
            data-crumb={project ? "" : undefined}
            data-layout="brief"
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
                        <h1 className="mn_PageTitle" tabIndex={returnToItem === undefined ? undefined : -1}>
                            {missionLabel(mission)}
                        </h1>
                    </div>
                    <BriefHeadMarks facts={mission} />
                    {closed ? (
                        <span className="mn_StateTag">{handedTo ? `Handed to ${handedTo}` : "Closed"}</span>
                    ) : null}
                    <span className="mn_Break mn_Break_tabs" aria-hidden="true" />
                    {tabs}
                </div>
                {tab === "board" ? (
                    <Board
                        detail={detail}
                        now={now}
                        onOpenItem={onOpenItem}
                        done={done}
                        cursor={cursor}
                        loading={loading}
                        failed={failed}
                        load={load}
                        showDone={!!(sharedDone || loadClosedItems)}
                    />
                ) : (
                    <>
                        <MissionTrack
                            detail={detail}
                            now={now}
                            onJump={onJump}
                            onOpenItem={onOpenItem}
                            onEarlier={() => {
                                timeline.current?.focus({ preventScroll: true });
                                timeline.current?.scrollIntoView?.({ block: "start" });
                            }}
                        />
                        <BriefLead detail={detail} now={now} onTrackerLink={onTrackerLink} />
                        {closedCard}
                        {sharedAccess}
                        <div className="mn_BriefCols">
                            <WaitingCard
                                items={columns.needsYou}
                                asks={asks}
                                busy={answering}
                                onAnswer={onAnswer}
                                onOpenItem={onOpenItem}
                            />
                            <DoneTimeline
                                sectionRef={timeline}
                                milestones={detail.milestones ?? []}
                                closed={sharedAccess ? null : done}
                                decisions={closedRead}
                                now={now}
                                onJump={onJump}
                                onOpenItem={onOpenItem}
                            />
                            {documents}
                        </div>
                        <BriefFoot pills={pills} onClose={canClose ? () => setSheet("close") : undefined} />
                        {footPanel}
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
            {sheet === "facts" && onEditFacts && (
                <FactsSheet facts={mission} onSave={onEditFacts} onDone={() => setSheet(null)} />
            )}
            {sheet === "close" && onClose ? (
                <CloseMissionSheet openItems={mission.open_items} onClose={onClose} onDone={() => setSheet(null)} />
            ) : null}
            {sheet === "include" && onKeepOut && (
                <IncludeMissionSheet
                    recipients={projectRecipients}
                    onInclude={(share) => onKeepOut(false, share)}
                    onDone={() => setSheet(null)}
                />
            )}
            {sheet === "move" && onMove ? (
                <MoveSheet
                    currentProjectId={mission.project_id}
                    mission={mission}
                    targets={moveTargets}
                    onMove={onMove}
                    onDone={() => setSheet(null)}
                />
            ) : null}
        </div>
    );
}
