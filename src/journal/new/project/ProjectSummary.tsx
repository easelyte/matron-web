/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useRef, useState } from "react";

import { dateTimeFormat, formatShortDate } from "../../date-format";
import type { MatronJournalClient } from "../../client";
import { ChevronRightIcon, ConversationsIcon, DecisionsIcon, FileIcon, ImageFileIcon, ProjectsIcon } from "../../icons";
import { MarkdownBody } from "../../markdown";
import { snippetText } from "../../plain-text";
import { decisionAt, fileRowId, isImage } from "../../tracker/projectActivity";
import type { Milestone, ProjectDecisionRow, ProjectDetail, ProjectSection, TrackerLinkHandler } from "../../types";
import { BriefHeadMarks, BriefFoot, BriefSection, PrLines, WaitingCard, type FootPill } from "../page/brief";
import { HEALTH_LABELS, missionHealth, fixedWhen, prLinks, splitStatus, withoutPrUrls } from "../page/brief-model";
import { shortAge } from "../page/parts";
import type { useWaitingCard } from "../page/waiting";
import { FileTile } from "./FileTile";
import { ProjectNext } from "./ProjectNext";
import { decisionWord, missionName, missionNow, sortMissions } from "./model";
import { KeptOut } from "./ProjectSectionFrame";

export interface ProjectSummaryProps {
    detail: ProjectDetail;
    next?: string | null;
    retryNext?: () => void;
    suggestionsClient?: MatronJournalClient;
    waiting?: ReturnType<typeof useWaitingCard>;
    allWaiting?: boolean;
    onToggleWaiting?: () => void;
    onOpenSection?: (section: ProjectSection) => void;
    onOpenMission?: (num: number) => void;
    onOpenItem: (num: number) => void;
    onJump?: (milestone: Milestone) => void;
    onTrackerLink?: TrackerLinkHandler;
    thumbUrl?: (blobId: string) => Promise<string>;
    now: number;
    editStatus?: React.ReactNode;
    addMission?: React.ReactNode;
    panel: "chats" | "decisions" | "about" | null;
    setPanel: (panel: ProjectSummaryProps["panel"]) => void;
    sharing?: React.ReactNode;
    loadingMore?: boolean;
    onLoadMoreDecisions?: () => Promise<void>;
}

/** Join meta without letting a separator start a line. */
const metaLine = (...parts: (string | undefined)[]): string => parts.filter(Boolean).join("\u00a0· ");

function DecisionRows({
    rows,
    detail,
    now,
    onOpenItem,
}: Pick<ProjectSummaryProps, "detail" | "now" | "onOpenItem"> & {
    rows: readonly ProjectDecisionRow[];
}): React.ReactElement {
    return (
        <ul className="mn_DecList">
            {rows.map((row) => (
                <li key={row.id}>
                    <button className="mn_DecList_row" type="button" onClick={() => onOpenItem(row.num)}>
                        <span className="mn_DecList_title">{row.title}</span>
                        <span className="mn_DecList_meta">
                            {metaLine(
                                missionName(
                                    detail.missions.find(
                                        (mission) => mission.num === row.mission_num || mission.id === row.mission_id,
                                    ),
                                ),
                                decisionWord(row),
                                fixedWhen(decisionAt(row), now),
                            )}
                        </span>
                    </button>
                </li>
            ))}
        </ul>
    );
}

export function ProjectSummary(props: ProjectSummaryProps): React.ReactElement {
    const { detail, now, next, retryNext, onOpenItem, onOpenSection, panel, setPanel, onTrackerLink } = props;
    const { project, missions, decisions, files, sessions_by_box: boxes } = detail;
    const open = project.state === "open";
    const goal = snippetText((project.body ?? "").trim().split(/\r?\n\s*\r?\n/, 1)[0]);
    const showGoal = goal.length > 0 && goal.length <= 140;
    const status = splitStatus(open ? project.status : project.close_summary);
    const age = shortAge(project.status_updated_at, now);
    const ago = age === "now" ? "just now" : `${age} ago`;
    const byline = open
        ? status &&
          age &&
          (project.status_by === "user"
              ? `Edited by you ${ago}`
              : `Updated ${ago}${project.status_by === "agent" ? " by your agent" : ""}`)
        : `Closed ${formatShortDate(project.updated_at)}`;
    const waits = props.allWaiting ? detail.needs_you : detail.needs_you.slice(0, 3);
    const waitingRegion = useRef<HTMLDivElement>(null);
    const [decisionsFailed, setDecisionsFailed] = useState(false);
    useEffect(() => {
        if (props.allWaiting)
            waitingRegion.current?.querySelector<HTMLButtonElement>(".mn_WaitAsk:nth-of-type(4) button")?.focus();
    }, [props.allWaiting]);
    const active = open ? sortMissions(detail, now) : [];
    const boxesByCount = Object.entries(boxes).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const chatCount = boxesByCount.reduce((total, [, count]) => total + count, 0);
    const pills: FootPill[] = [];
    const pill = (
        id: "missions" | "files" | NonNullable<typeof panel>,
        label: string,
        icon: React.ReactNode,
        count?: number,
    ) => {
        if (count === 0) return;
        const section = id === "missions" || id === "files" ? id : null;
        const expanded = section ? undefined : panel === id;
        pills.push({
            id,
            label,
            icon,
            count,
            expanded,
            controls: "project-panel",
            onSelect: () =>
                section ? onOpenSection?.(section) : setPanel(expanded ? null : (id as NonNullable<typeof panel>)),
        });
    };
    pill("missions", "Missions", <ProjectsIcon />, missions.length);
    pill("chats", "Chats", <ConversationsIcon />, chatCount);
    pill("files", "Files", <ImageFileIcon />, files?.total ?? 0);
    pill("decisions", "Decisions", <DecisionsIcon />, decisions?.total ?? 0);
    pill("about", "About", <FileIcon />);

    const monday = new Date(now);
    monday.setHours(0, 0, 0, 0);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const weekStart = monday.getTime();
    monday.setDate(monday.getDate() + 7);
    const weekEnd = monday.getTime();
    const inWeek = (at = 0): boolean => at >= weekStart && at < weekEnd;
    const milestones = (detail.milestones?.rows ?? detail.recent_milestones).filter((row) => row.kind === "progress");
    const images = files?.rows.filter(isImage) ?? [];
    const thisWeek =
        milestones.some((row) => inWeek(row.created_at)) || images.some((file) => inWeek(file.posted_at ?? 0));
    const showWork = (at: number | null | undefined): boolean => (thisWeek ? inWeek(at ?? 0) : (at ?? 0) < weekStart);
    const done = milestones.filter((row) => showWork(row.created_at)).slice(0, 5);
    const pictures = images.filter((row) => showWork(row.posted_at)).slice(0, 3);
    const weekday = dateTimeFormat(undefined, { weekday: "short" });
    const workMeta = (num: number | null | undefined, at: number | null | undefined): string =>
        metaLine(missionName(missions.find((mission) => mission.num === num)), at ? weekday.format(at) : undefined);
    const earlier = !!(detail.milestones?.total ?? detail.recent_milestones.length);
    return (
        <>
            {showGoal && <p className="mn_PjGoal mn_BriefLead_big">{goal}</p>}
            <section className="mn_BriefLead mn_PjStatus" data-goal={showGoal || undefined}>
                <BriefSection
                    title={open ? "Where we are" : "How it ended"}
                    note={open && <BriefHeadMarks facts={project} />}
                    trailing={props.editStatus}
                />
                {status?.lead && (
                    <div className="mn_BriefLead_big">
                        <MarkdownBody text={status.lead} label="project-lead" onTrackerLink={onTrackerLink} />
                    </div>
                )}
                {status?.rest && (
                    <div className="mn_BriefLead_para">
                        <MarkdownBody text={status.rest} label="project-status" onTrackerLink={onTrackerLink} />
                    </div>
                )}
                {open && !status && <p className="mn_BriefLead_empty">No status yet.</p>}
                {byline && <p className="mn_BriefEmpty mn_PjByline">{byline}</p>}
            </section>
            {(waits.length > 0 || open) && (
                <div className="mn_PjLanes">
                    {waits.length > 0 && (
                        <div ref={waitingRegion} className="mn_PjWaiting">
                            <WaitingCard
                                items={waits}
                                count={detail.needs_you.length}
                                context={(ref) =>
                                    missionName(missions.find((mission) => mission.id === ref.mission_id))
                                }
                                asks={props.waiting?.asks}
                                busy={props.waiting?.answering}
                                onAnswer={props.waiting?.onAnswer}
                                onOpenItem={onOpenItem}
                            >
                                {detail.needs_you.length > 3 && (
                                    <button type="button" className="mn_BriefMore" onClick={props.onToggleWaiting}>
                                        {props.allWaiting ? "Show less" : `Show all ${detail.needs_you.length}`}
                                    </button>
                                )}
                            </WaitingCard>
                        </div>
                    )}
                    {open && (
                        <section className="mn_BriefSection mn_PjNow">
                            <BriefSection title="Now" />
                            {active.length ? (
                                <ul>
                                    {active.slice(0, 5).map((mission) => {
                                        const title = missionName(mission);
                                        const health = missionHealth(mission);
                                        const { activity, label, summary } = missionNow(mission, detail, now);
                                        return (
                                            <li key={mission.id}>
                                                <button
                                                    type="button"
                                                    title={title}
                                                    data-activity={activity}
                                                    data-health={health ?? undefined}
                                                    className="mn_DoneRow_open mn_BriefNow"
                                                    onClick={() => props.onOpenMission?.(mission.num)}
                                                >
                                                    <span
                                                        className={health ? "mn_BriefHealth_dot" : "mn_BriefNow_dot"}
                                                        aria-hidden="true"
                                                    />
                                                    <span className="mn_PjNowText">
                                                        <span className="mn_DoneRow_title">
                                                            {title}
                                                            <KeptOut project={project} mission={mission} />
                                                        </span>
                                                        <span className="mn_BriefEmpty">
                                                            {metaLine(
                                                                health ? HEALTH_LABELS[health] : undefined,
                                                                label,
                                                                summary,
                                                            )}
                                                        </span>
                                                    </span>
                                                </button>
                                            </li>
                                        );
                                    })}
                                </ul>
                            ) : (
                                <p className="mn_BriefEmpty">
                                    {missions.length ? "No open missions." : "No missions yet."}
                                </p>
                            )}
                            {!missions.length && props.addMission}
                            {active.length > 0 && (
                                <button
                                    className="mn_BriefMore"
                                    type="button"
                                    onClick={() => onOpenSection?.("missions")}
                                >
                                    All missions <ChevronRightIcon aria-hidden="true" />
                                </button>
                            )}
                        </section>
                    )}
                    {open && (
                        <ProjectNext
                            client={props.suggestionsClient}
                            projectId={project.id}
                            next={next}
                            retryNext={retryNext}
                        />
                    )}
                </div>
            )}
            {(done.length > 0 || pictures.length > 0 || earlier) && (
                <section className="mn_BriefSection mn_PjDone">
                    <BriefSection
                        title={thisWeek || (!done.length && !pictures.length) ? "Done this week" : "Done lately"}
                        trailing={
                            earlier && (
                                <button
                                    className="mn_BriefMore"
                                    data-section="history"
                                    type="button"
                                    onClick={() => onOpenSection?.("history")}
                                >
                                    Earlier weeks <ChevronRightIcon aria-hidden="true" />
                                </button>
                            )
                        }
                    />
                    {pictures.length > 0 && props.thumbUrl && (
                        <div className="mn_PjFiles">
                            {pictures.map((file) => (
                                <FileTile
                                    key={fileRowId(file)}
                                    file={file}
                                    kind="raster"
                                    now={now}
                                    thumbUrl={props.thumbUrl!}
                                    caption={file.caption || undefined}
                                    subline={workMeta(file.mission_num, file.posted_at)}
                                    onOpen={() => onOpenSection?.("files")}
                                />
                            ))}
                        </div>
                    )}
                    {done.length > 0 && (
                        <ul className="mn_PjDoneRows">
                            {done.map((row) => (
                                <li key={row.id}>
                                    <button
                                        type="button"
                                        className="mn_DoneRow_open"
                                        onClick={() => props.onJump?.(row)}
                                    >
                                        <span className="mn_DoneRow_title">
                                            {withoutPrUrls(row.title) || row.title}
                                        </span>
                                        <span className="mn_BriefEmpty">
                                            {workMeta(row.mission_num, row.created_at)}
                                        </span>
                                    </button>
                                    <PrLines prs={prLinks(row.title, row.body)} />
                                </li>
                            ))}
                        </ul>
                    )}
                </section>
            )}
            {!!decisions?.rows.length && (
                <section className="mn_BriefSection mn_PjDecisions">
                    <BriefSection
                        title="Decisions"
                        trailing={
                            <button
                                className="mn_BriefMore"
                                type="button"
                                onClick={(event) => {
                                    event.currentTarget
                                        .closest(".mn_ProjectHost")
                                        ?.querySelector<HTMLButtonElement>('[data-pill="decisions"]')
                                        ?.focus();
                                    setPanel("decisions");
                                }}
                            >
                                All decisions
                            </button>
                        }
                    />
                    <DecisionRows rows={decisions.rows.slice(0, 4)} detail={detail} now={now} onOpenItem={onOpenItem} />
                </section>
            )}
            <BriefFoot pills={pills} />
            {panel && (
                <section
                    className="mn_FootPanel"
                    id="project-panel"
                    aria-label={panel === "about" ? "About" : panel === "chats" ? "Chats" : "Decisions"}
                >
                    {panel === "about" && (
                        <>
                            {project.body?.trim() ? (
                                <MarkdownBody text={project.body} label="project-about" onTrackerLink={onTrackerLink} />
                            ) : (
                                <p className="mn_BriefEmpty">No description.</p>
                            )}
                            {props.sharing}
                        </>
                    )}
                    {panel === "chats" && (
                        <p className="mn_BriefEmpty">
                            {metaLine(...boxesByCount.map(([box, count]) => `${box} ${count}`))}
                        </p>
                    )}
                    {panel === "decisions" && decisions && (
                        <>
                            <DecisionRows rows={decisions.rows} detail={detail} now={now} onOpenItem={onOpenItem} />
                            {decisionsFailed && decisions.next_before && (
                                <p role="alert">Couldn’t load more decisions.</p>
                            )}
                            {decisions.next_before && props.onLoadMoreDecisions && (
                                <button
                                    className="mn_BriefMore"
                                    type="button"
                                    disabled={props.loadingMore}
                                    onClick={() => {
                                        setDecisionsFailed(false);
                                        void props.onLoadMoreDecisions?.().catch(() => setDecisionsFailed(true));
                                    }}
                                >
                                    {props.loadingMore ? "Loading…" : decisionsFailed ? "Retry" : "Load more decisions"}
                                </button>
                            )}
                        </>
                    )}
                </section>
            )}
        </>
    );
}
