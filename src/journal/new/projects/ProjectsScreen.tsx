/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Projects in the new look: a weekly timeline. Presentational: ProjectsMount loads the timeline and
 * wires the taps.
 *
 * A sidebar lists the weeks (each opens to the projects that moved in it), "Earlier weeks", then
 * All projects and the "Worth a look" lists (Went quiet, Open a long time, Finished). The main pane
 * shows the chosen page: a week's story cards (Tiles or List) with "Also moved", or a list. All
 * projects keeps the dashboard's filter, New project, missions not in a project, the quiet fold
 * and closed projects. Wide: sidebar and main side by side. Narrow (under the frame's stack line):
 * the current week's page with a bar (back, "Projects" and its count, a page picker that offers the
 * sidebar's pages) and the Worth a look rows under the week.
 */

import { snippetText } from "../../plain-text";
import { PrototypeIcon } from "../prototype-icon";
import { ScreenEmpty } from "../primitives/ScreenEmpty";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon, ProjectsIcon } from "../../icons";
import { SearchField } from "../../search-field";
import { isQuietMission, missionLastActivity, openMissionCount } from "../../tracker/ProjectsDashboard";
import { filterProjects, filterTerms, missionMatches } from "../../tracker/projectsFilter";
import type {
    Mission,
    Project,
    TimelineFinishedPage,
    TimelineListRow,
    TimelineMedia,
    TimelineStory,
    TimelineWeek,
    TimelineWeekSummary,
} from "../../types";
import { useLazyMediaUrl } from "../page/lazy-media";
import { NeedsYouPill } from "../page/parts";
import { TrackerHeadArrows, TrackerHeadStacked } from "../shell/HistoryArrows";
import { ListSplitDivider, useListSplit } from "../shell/ListSplit";
import { PillButton } from "../primitives/primitives";
import { SHELL_PHONE_MAX, SHELL_STACKED_MAX } from "../shell/shell-layout";
import {
    finishedAgo,
    isPicture,
    movedAgo,
    readProjectsView,
    saveProjectsView,
    openFor,
    pageTitle,
    quietFor,
    samePage,
    weekLabel,
    weekRange,
    type ProjectsPage,
    type ProjectsView,
} from "./model";
import "../legacy-palette.pcss";
import "./projects.pcss";

/** A load: undefined while in flight, "error" when it failed, else the data. */
export type Loaded<T> = T | "error" | undefined;

export interface ProjectsScreenProps {
    now: number;
    weeks: Loaded<TimelineWeekSummary[]>;
    /** Older weeks exist past the loaded ones. */
    moreWeeks?: boolean;
    onMoreWeeks?: () => void;
    /** Each week's page, by week key, as far as loaded. */
    weekPages: Record<string, Loaded<TimelineWeek>>;
    onLoadWeek: (week: string) => void;
    onForgetWeek?: (week: string) => void;
    quiet: Loaded<{ total: number; rows: TimelineListRow[] }>;
    long: Loaded<{ total: number; rows: TimelineListRow[] }>;
    finished: Loaded<TimelineFinishedPage>;
    onMoreFinished?: () => void;
    onRetry: () => void;
    /** Every project and loaded mission, for All projects and the needs-you counts. */
    projects: Project[];
    missions: Mission[];
    page: ProjectsPage;
    onPage: (page: ProjectsPage) => void;
    query?: string;
    onQuery?: (query: string) => void;
    openWeeks?: ReadonlySet<string>;
    onOpenWeeks?: (weeks: ReadonlySet<string>) => void;
    moreWeeksLoading?: boolean;
    moreWeeksError?: boolean;
    onOpenProject: (num: number) => void;
    onOpenMission: (num: number) => void;
    /** "New project": opens its sheet. Without it, no button. */
    onNewProject?: () => void;
    /** A story picture's URL. */
    mediaUrl?: (blobId: string) => Promise<string>;
    /** Heads All projects (the Coordinator's latest briefing). */
    allHeader?: React.ReactNode;
    /** Forces a layout; by default it follows the screen's width (wide, stacked under the frame's stack line, phone under 600). */
    layout?: ProjectsLayout;
    /** The narrow bar's ‹ button. Without it, no button. */
    onBack?: () => void;
    /** A page shown in place of the main pane (a mission or project), the sidebar staying beside it. */
    detail?: React.ReactNode;
    /** The project the detail belongs to: its sidebar row is marked, and no week or list page is. */
    selectedProject?: number | null;
}

export type ProjectsLayout = "wide" | "stacked" | "phone";

const NARROW_PX = 760;
const PHONE_PX = 600;

const ClockIcon = (): React.ReactElement => <PrototypeIcon name="clock" />;
const HourglassIcon = (): React.ReactElement => <PrototypeIcon name="hourglass" />;
const CheckMarkIcon = (): React.ReactElement => <PrototypeIcon name="check" />;
const TilesIcon = (): React.ReactElement => (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6">
        <rect x="2" y="2" width="5.5" height="5.5" rx="1.2" />
        <rect x="10.5" y="2" width="5.5" height="5.5" rx="1.2" />
        <rect x="2" y="10.5" width="5.5" height="5.5" rx="1.2" />
        <rect x="10.5" y="10.5" width="5.5" height="5.5" rx="1.2" />
    </svg>
);
const ListIcon = (): React.ReactElement => (
    <svg
        width="18"
        height="18"
        viewBox="0 0 18 18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
    >
        <path d="M6.5 4.5h9M6.5 9h9M6.5 13.5h9" />
        <circle cx="2.7" cy="4.5" r=".6" />
        <circle cx="2.7" cy="9" r=".6" />
        <circle cx="2.7" cy="13.5" r=".6" />
    </svg>
);

function Media({
    media,
    mediaUrl,
}: {
    media: TimelineMedia | null;
    mediaUrl?: (blobId: string) => Promise<string>;
}): React.ReactElement {
    const art = useRef<HTMLSpanElement>(null);
    const picture = media && isPicture(media.content_type);
    const src = useLazyMediaUrl(art, media && picture ? media.blob_id : null, mediaUrl);
    return (
        <span ref={art} className={`mn_PxArt${src ? "" : " mn_PxArt_empty"}`} aria-hidden="true">
            {src ? <img src={src} alt="" loading="lazy" decoding="async" /> : <ProjectsIcon />}
            {media && !picture && media.name ? <span className="mn_PxArt_name">{media.name}</span> : null}
        </span>
    );
}

function Marks({ story }: { story: TimelineStory }): React.ReactElement | null {
    const { for_you: forYou, done, next } = story.marks;
    if (!forYou && !done && !next) return null;
    return (
        <span className="mn_PxMarks">
            {forYou ? (
                <span className="mn_PxMark mn_PxMark_you">
                    <span className="mn_Dot mn_Dot_waiting" aria-hidden="true" />
                    {forYou} for you
                </span>
            ) : null}
            {done ? <span className="mn_PxMark mn_PxMark_done">✓ {done} done</span> : null}
            {next ? <span className="mn_PxMark mn_PxMark_next">› Next</span> : null}
        </span>
    );
}

/** The same media panel and card body serve week stories and the project directory. */
function ProjectCard({
    title,
    media,
    view,
    mediaUrl,
    onOpen,
    children,
}: {
    title: string;
    media: TimelineMedia | null;
    view: ProjectsView;
    mediaUrl?: (blobId: string) => Promise<string>;
    onOpen: () => void;
    children: React.ReactNode;
}): React.ReactElement {
    return (
        <button type="button" className={view === "tiles" ? "mn_PxCard" : "mn_PxRow"} onClick={onOpen}>
            <Media media={media} mediaUrl={mediaUrl} />
            <span className="mn_PxCard_body">
                <span className="mn_PxCard_title">{title}</span>
                {children}
            </span>
        </button>
    );
}

function Status({ loaded, onRetry }: { loaded: "error" | undefined; onRetry: () => void }): React.ReactElement {
    return loaded === "error" ? (
        <div className="mn_PxStatus" role="status">
            <p>Couldn't load this page.</p>
            <button type="button" className="mn_TextButton" onClick={onRetry}>
                Try again
            </button>
        </div>
    ) : (
        <div className="mn_PxStatus" role="status">
            <p>Loading…</p>
        </div>
    );
}

function FlatRow({
    title,
    note,
    trailing,
    onOpen,
}: {
    title: string;
    note?: string | null;
    trailing?: React.ReactNode;
    onOpen: () => void;
}): React.ReactElement {
    return (
        <button type="button" className="mn_PxFlat" onClick={onOpen}>
            <span className="mn_PxFlat_title">{title}</span>
            {trailing}
            {note ? <span className="mn_PxFlat_note">{note}</span> : null}
        </button>
    );
}

function AllProjects({
    projects,
    missions,
    now,
    header,
    view,
    weekPages,
    mediaUrl,
    query: controlledQuery,
    onQuery,
    onOpenProject,
    onOpenMission,
    onNewProject,
}: {
    projects: Project[];
    missions: Mission[];
    now: number;
    header?: React.ReactNode;
    view: ProjectsView;
    weekPages: ProjectsScreenProps["weekPages"];
    mediaUrl?: ProjectsScreenProps["mediaUrl"];
    query?: string;
    onQuery?: (query: string) => void;
    onOpenProject: (num: number) => void;
    onOpenMission: (num: number) => void;
    onNewProject?: () => void;
}): React.ReactElement {
    const [localQuery, setLocalQuery] = useState("");
    const query = controlledQuery ?? localQuery;
    const setQuery = controlledQuery === undefined ? setLocalQuery : onQuery;
    const [showQuiet, setShowQuiet] = useState(false);
    const [showClosed, setShowClosed] = useState(false);
    const terms = filterTerms(query);
    const filtering = terms.length > 0;
    const allOpen = projects.filter((project) => project.state === "open");
    const open = filterProjects(terms, allOpen, missions).sort(
        (a, b) => b.project.last_activity_at - a.project.last_activity_at,
    );
    const closed = filterProjects(
        terms,
        projects.filter((project) => project.state !== "open" && project.merged_into_num == null),
        missions,
    );
    const loose = missions.filter((m) => m.state === "open" && !m.project_id && missionMatches(terms, m));
    const active = loose.filter((m) => !isQuietMission(m, now));
    const quiet = loose
        .filter((m) => isQuietMission(m, now))
        .sort((a, b) => missionLastActivity(b) - missionLastActivity(a));
    // Reuse the most recent available story media; projects without it use the same art
    // as a week's card without a picture. No extra timeline or blob requests for the list.
    const mediaByProject = new Map<number, TimelineMedia>();
    if (view === "tiles") {
        const loaded = Object.values(weekPages)
            .filter((week): week is TimelineWeek => !!week && week !== "error")
            .sort((a, b) => b.start - a.start);
        for (const week of loaded) {
            for (const story of week.stories) {
                if (story.media && !mediaByProject.has(story.project.num))
                    mediaByProject.set(story.project.num, story.media);
            }
        }
    }
    const projectRow = (project: Project, matched?: string): React.ReactElement => (
        <FlatRow
            key={project.id}
            title={project.title}
            note={project.state === "open" ? movedAgo(project.last_activity_at, now) : "Closed"}
            trailing={
                <>
                    {matched ? <span className="mn_PxFlat_match">Mission: {matched}</span> : null}
                    <NeedsYouPill count={project.needs_you} />
                    {project.state === "open" ? (
                        <span className="mn_PxFlat_count">{openMissionCount(project)} open</span>
                    ) : null}
                </>
            }
            onOpen={() => onOpenProject(project.num)}
        />
    );
    const missionRow = (mission: Mission): React.ReactElement => (
        <FlatRow
            key={mission.id}
            title={`#${mission.num} ${mission.title}`}
            note={movedAgo(missionLastActivity(mission), now)}
            trailing={<NeedsYouPill count={mission.needs_you} />}
            onOpen={() => onOpenMission(mission.num)}
        />
    );
    return (
        <>
            {header}
            <div className="mn_PxFilter">
                <SearchField
                    className="mn_PxFilter_field"
                    label="Filter projects"
                    placeholder="Filter projects"
                    value={query}
                    onChange={(value) => setQuery?.(value)}
                />
                {filtering ? (
                    <span className="mn_PxFilter_count" role="status">
                        {open.length} of {allOpen.length}
                    </span>
                ) : null}
                {onNewProject ? (
                    <PillButton variant="outline" onClick={onNewProject}>
                        New project
                    </PillButton>
                ) : null}
            </div>
            {open.length === 0 && closed.length === 0 && loose.length === 0 ? (
                filtering ? (
                    <ScreenEmpty icon="search">No projects match “{query.trim()}”</ScreenEmpty>
                ) : (
                    <ScreenEmpty icon="projects">No projects yet</ScreenEmpty>
                )
            ) : null}
            <div className={view === "tiles" ? "mn_PxGrid mn_PxAllGrid" : "mn_PxList"}>
                {open.map(({ project, matchedMission }) =>
                    view === "list" ? (
                        projectRow(project, matchedMission)
                    ) : (
                        <ProjectCard
                            key={project.id}
                            title={project.title}
                            view={view}
                            media={mediaByProject.get(project.num) ?? null}
                            mediaUrl={mediaUrl}
                            onOpen={() => onOpenProject(project.num)}
                        >
                            <span className="mn_PxAllMoved">{movedAgo(project.last_activity_at, now)}</span>
                            {matchedMission ? (
                                <span className="mn_PxCard_project">Mission: {matchedMission}</span>
                            ) : null}
                            <span className="mn_PxMarks">
                                <NeedsYouPill count={project.needs_you} />
                                <span className="mn_PxFlat_count">{openMissionCount(project)} open</span>
                            </span>
                        </ProjectCard>
                    ),
                )}
            </div>
            {active.length > 0 ? (
                <>
                    <h3 className="mn_Section mn_PxSection">Missions not in a project</h3>
                    <div className="mn_PxList">{active.map(missionRow)}</div>
                </>
            ) : null}
            {quiet.length > 0 ? (
                <>
                    <button
                        type="button"
                        className="mn_TextButton mn_PxFold"
                        aria-expanded={showQuiet || filtering}
                        onClick={() => setShowQuiet((value) => !value)}
                    >
                        Quiet for over a week ({quiet.length})
                    </button>
                    {showQuiet || filtering ? <div className="mn_PxList">{quiet.map(missionRow)}</div> : null}
                </>
            ) : null}
            {closed.length > 0 ? (
                <>
                    <button
                        type="button"
                        className="mn_TextButton mn_PxFold"
                        aria-expanded={showClosed || filtering}
                        onClick={() => setShowClosed((value) => !value)}
                    >
                        {showClosed ? "Hide closed" : `Closed (${closed.length})`}
                    </button>
                    {showClosed || filtering ? (
                        <div className="mn_PxList">{closed.map(({ project }) => projectRow(project))}</div>
                    ) : null}
                </>
            ) : null}
        </>
    );
}

export function ProjectsScreen(props: ProjectsScreenProps): React.ReactElement {
    const {
        now,
        weeks,
        moreWeeks,
        onMoreWeeks,
        weekPages,
        onLoadWeek,
        onForgetWeek,
        quiet,
        long,
        finished,
        onMoreFinished,
        onRetry,
        projects,
        missions,
        page,
        onPage,
        onOpenProject,
        onOpenMission,
        onNewProject,
        mediaUrl,
        allHeader,
    } = props;
    const [weekView, setWeekView] = useState(() => readProjectsView("week"));
    const [allView, setAllView] = useState(() => readProjectsView("all"));
    const view = page.kind === "all" ? allView : weekView;
    const setView = (next: ProjectsView): void => {
        const destination = page.kind === "all" ? "all" : "week";
        saveProjectsView(destination, next);
        (destination === "all" ? setAllView : setWeekView)(next);
    };
    const host = useRef<HTMLDivElement>(null);
    const split = useListSplit(host, "matron-list-width.projects", 234, 180, 480);
    const [measured, setMeasured] = useState<ProjectsLayout>("wide");
    useLayoutEffect(() => {
        const el = host.current;
        if (!el || props.layout !== undefined) return;
        // The new frame measures the whole shell, not the Projects pane beside the rail.
        const shell = el.closest<HTMLElement>('[data-shell="new"]');
        const measure = (): void => {
            const width = (shell ?? el).clientWidth;
            const narrow = shell ? SHELL_STACKED_MAX + 1 : NARROW_PX;
            const phone = shell ? SHELL_PHONE_MAX + 1 : PHONE_PX;
            setMeasured(width <= 0 || width >= narrow ? "wide" : width < phone ? "phone" : "stacked");
        };
        measure();
        if (typeof ResizeObserver === "undefined") return;
        const watch = new ResizeObserver(measure);
        watch.observe(shell ?? el);
        return () => watch.disconnect();
    }, [props.layout]);
    const layout = props.layout ?? measured;
    const phone = layout === "phone";
    const stacked = layout === "stacked";
    const narrow = layout !== "wide";
    // Stacked: the list of pages, until one is chosen, then that page with a Back link.
    const [mainShown, setMainShown] = useState(false);
    const [picking, setPicking] = useState(false);
    useEffect(() => {
        if (!picking) return;
        const onKey = (event: KeyboardEvent): void => {
            if (event.key === "Escape") setPicking(false);
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [picking]);
    const weekList = Array.isArray(weeks) ? weeks : [];
    const [localOpen, setLocalOpen] = useState<ReadonlySet<string>>(() => new Set());
    const open = props.openWeeks ?? localOpen;
    const setOpen = props.openWeeks === undefined ? setLocalOpen : props.onOpenWeeks;
    // The week on screen starts open in the sidebar.
    const shownWeek = page.kind === "week" ? page.week : undefined;
    const isOpen = (week: string): boolean => open.has(week) || (!open.has(`-${week}`) && week === shownWeek);
    const toggle = (week: string): void => {
        const now = isOpen(week);
        const next = new Set(open);
        next.delete(week);
        next.delete(`-${week}`);
        next.add(now ? `-${week}` : week);
        setOpen?.(next);
        if (now && week !== shownWeek) onForgetWeek?.(week);
    };
    // Open weeks and the shown week load; a week the user collapses drops its page.
    useEffect(() => {
        const wanted = new Set([...open].filter((week) => !week.startsWith("-")));
        if (shownWeek) wanted.add(shownWeek);
        for (const week of wanted) {
            if (weekPages[week] === undefined) onLoadWeek(week);
        }
    }, [open, shownWeek, weekPages, onLoadWeek]);

    const needs = useMemo(() => new Map(projects.map((project) => [project.num, project.needs_you])), [projects]);

    const go = (next: ProjectsPage): void => {
        onPage(next);
        setPicking(false);
        setMainShown(true);
    };

    const navRow = (target: ProjectsPage, label: string, count?: number | null, icon?: React.ReactNode) => (
        <button
            type="button"
            className={`mn_PxNav${props.detail == null && samePage(page, target) ? " mn_PxNav_on" : ""}`}
            aria-current={props.detail == null && samePage(page, target) ? "page" : undefined}
            onClick={() => go(target)}
        >
            {icon ? <span className="mn_PxNav_icon">{icon}</span> : null}
            <span className="mn_PxNav_label">{label}</span>
            {count != null ? <span className="mn_PxNav_count">{count}</span> : null}
        </button>
    );

    const openProjects = projects.filter((project) => project.state === "open").length;
    // The pages, as the sidebar lists them (with each week's projects) and as the narrow picker does.
    const pages = (wide: boolean): React.ReactElement => (
        <>
            {weeks === undefined || weeks === "error" ? <Status loaded={weeks} onRetry={onRetry} /> : null}
            {weekList.map((week) => {
                if (!wide)
                    return (
                        <React.Fragment key={week.week}>
                            {navRow({ kind: "week", week: week.week }, weekLabel(week, now))}
                        </React.Fragment>
                    );
                const expanded = isOpen(week.week);
                const data = expanded ? weekPages[week.week] : undefined;
                const seen = new Set<number>();
                const rows =
                    data && data !== "error"
                        ? [...data.stories.flatMap((story) => [story.project, ...story.projects]), ...data.also].filter(
                              (project) => !seen.has(project.num) && seen.add(project.num),
                          )
                        : undefined;
                return (
                    <div key={week.week} className="mn_PxWeek">
                        <div className="mn_PxWeek_row">
                            {week.moved > 0 ? (
                                <button
                                    type="button"
                                    className={`mn_PxDisc${expanded ? " mn_PxDisc_open" : ""}`}
                                    aria-label={`${expanded ? "Hide" : "Show"} the projects that moved`}
                                    aria-expanded={expanded}
                                    onClick={() => toggle(week.week)}
                                >
                                    <ChevronRightIcon aria-hidden="true" />
                                </button>
                            ) : (
                                <span className="mn_PxDisc mn_PxDisc_none" />
                            )}
                            {navRow({ kind: "week", week: week.week }, weekLabel(week, now))}
                        </div>
                        {expanded && rows ? (
                            <div className="mn_PxWeek_projects">
                                {rows.map((row) => (
                                    <button
                                        key={row.num}
                                        type="button"
                                        className={`mn_PxSideProject${row.num === props.selectedProject ? " mn_PxSideProject_on" : ""}`}
                                        aria-current={row.num === props.selectedProject ? "page" : undefined}
                                        onClick={() => onOpenProject(row.num)}
                                    >
                                        <span className="mn_PxSideProject_title">{row.title}</span>
                                        {needs.get(row.num) ? (
                                            <span className="mn_PxSideProject_need" title="Needs you">
                                                {needs.get(row.num)}
                                            </span>
                                        ) : null}
                                    </button>
                                ))}
                            </div>
                        ) : null}
                    </div>
                );
            })}
            {moreWeeks && onMoreWeeks ? (
                <>
                    {props.moreWeeksError ? <p role="status">Couldn't load earlier weeks.</p> : null}
                    <button
                        type="button"
                        className="mn_PxNav mn_PxNav_more"
                        onClick={onMoreWeeks}
                        disabled={props.moreWeeksLoading}
                    >
                        <span className="mn_PxNav_label">
                            {props.moreWeeksLoading ? "Loading…" : props.moreWeeksError ? "Try again" : "Earlier weeks"}
                        </span>
                        {props.moreWeeksLoading ? null : <ChevronRightIcon aria-hidden="true" />}
                    </button>
                </>
            ) : null}
            <div className="mn_PxSide_gap" />
            {navRow({ kind: "all" }, "All projects", openProjects, <ProjectsIcon />)}
            <h3 className="mn_Section mn_PxSide_caption">Worth a look</h3>
            {navRow({ kind: "quiet" }, "Went quiet", quiet && quiet !== "error" ? quiet.total : null, <ClockIcon />)}
            {navRow(
                { kind: "long" },
                "Open a long time",
                long && long !== "error" ? long.total : null,
                <HourglassIcon />,
            )}
            {navRow({ kind: "finished" }, "Finished", null, <CheckMarkIcon />)}
        </>
    );
    const sidebar = (
        <nav className="mn_PxSide" aria-label="Projects">
            <h2 className="mn_PxSide_title">
                Projects
                <TrackerHeadStacked.Provider value={true}>
                    <TrackerHeadArrows />
                </TrackerHeadStacked.Provider>
            </h2>
            {pages(true)}
        </nav>
    );

    const week = page.kind === "week" ? weekList.find((w) => w.week === page.week) : undefined;
    const weekData = page.kind === "week" ? weekPages[page.week] : undefined;
    const viewSwitch = (
        <div className="mn_Seg" role="tablist" aria-label="Show as">
            {(["tiles", "list"] as const).map((id) => (
                <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={view === id}
                    className={`mn_Seg_item${view === id ? " mn_Seg_item_on" : ""}`}
                    onClick={() => setView(id)}
                >
                    {id === "tiles" ? <TilesIcon /> : <ListIcon />}
                    <span className="mn_PxSeg_label">{id === "tiles" ? "Tiles" : "List"}</span>
                </button>
            ))}
        </div>
    );

    const listRows = (
        loaded: Loaded<{ total: number; rows: TimelineListRow[] }>,
        note: (row: TimelineListRow) => string | null,
    ): React.ReactElement =>
        loaded === undefined || loaded === "error" ? (
            <Status loaded={loaded} onRetry={onRetry} />
        ) : loaded.rows.length === 0 ? (
            <div className="mn_PxStatus">
                <p>Nothing here.</p>
            </div>
        ) : (
            <div className="mn_PxList">
                {loaded.rows.map((row) => (
                    <FlatRow
                        key={row.project.id}
                        title={row.project.title}
                        note={note(row)}
                        trailing={<NeedsYouPill count={needs.get(row.project.num) ?? 0} />}
                        onOpen={() => onOpenProject(row.project.num)}
                    />
                ))}
                {loaded.total > loaded.rows.length ? (
                    <p className="mn_Empty">
                        Showing {loaded.rows.length} of {loaded.total}.
                    </p>
                ) : null}
            </div>
        );

    let body: React.ReactNode;
    if (page.kind === "week") {
        if (weekData === undefined || weekData === "error")
            body = <Status loaded={weekData} onRetry={() => onLoadWeek(page.week)} />;
        else if (weekData.stories.length === 0 && weekData.also.length === 0)
            body = (
                <div className="mn_PxStatus mn_PxEmpty">
                    <b>Nothing moved</b>
                    <p>No project had news this week.</p>
                </div>
            );
        else
            body = (
                <>
                    {weekData.lede ? <p className="mn_PxLede">{weekData.lede}</p> : null}
                    <div className={view === "tiles" ? "mn_PxGrid" : "mn_PxList"}>
                        {weekData.stories.map((story) => (
                            <ProjectCard
                                key={story.project.id}
                                title={story.title?.trim() || story.project.title}
                                media={story.media}
                                view={view}
                                mediaUrl={mediaUrl}
                                onOpen={() => onOpenProject(story.project.num)}
                            >
                                {story.title?.trim() && story.title.trim() !== story.project.title ? (
                                    <span className="mn_PxCard_project">{story.project.title}</span>
                                ) : null}
                                {story.sentence ? (
                                    <span className="mn_PxCard_text">{snippetText(story.sentence)}</span>
                                ) : null}
                                <Marks story={story} />
                            </ProjectCard>
                        ))}
                    </div>
                    {weekData.also.length > 0 ? (
                        <button type="button" className="mn_PxAlso" onClick={() => go({ kind: "all" })}>
                            <span>Also moved: {weekData.also.map((p) => p.title).join(", ")}</span>
                            <ChevronRightIcon aria-hidden="true" />
                        </button>
                    ) : null}
                </>
            );
    } else if (page.kind === "all") {
        body = (
            <AllProjects
                projects={projects}
                missions={missions}
                now={now}
                header={allHeader}
                view={allView}
                weekPages={weekPages}
                mediaUrl={mediaUrl}
                query={props.query}
                onQuery={props.onQuery}
                onOpenProject={onOpenProject}
                onOpenMission={onOpenMission}
                onNewProject={onNewProject}
            />
        );
    } else if (page.kind === "quiet") {
        body = listRows(quiet, (row) => quietFor(row.last_moved_at, now));
    } else if (page.kind === "long") {
        body = listRows(long, (row) => openFor(row.created_at, now));
    } else {
        body =
            finished === undefined || finished === "error" ? (
                <Status loaded={finished} onRetry={onRetry} />
            ) : finished.rows.length === 0 ? (
                <div className="mn_PxStatus">
                    <p>Nothing finished yet.</p>
                </div>
            ) : (
                <div className="mn_PxList">
                    {finished.rows.map((row) => (
                        <FlatRow
                            key={row.project.id}
                            title={row.project.title}
                            note={finishedAgo(row.finished_at, now)}
                            onOpen={() => onOpenProject(row.project.num)}
                        />
                    ))}
                    {finished.next_before && onMoreFinished ? (
                        <button type="button" className="mn_TextButton" onClick={onMoreFinished}>
                            Show more
                        </button>
                    ) : null}
                </div>
            );
    }

    const footRow = (target: ProjectsPage, label: string, count: number | null, icon: React.ReactNode) => (
        <button key={target.kind} type="button" className="mn_PxFoot_row" onClick={() => go(target)}>
            <span className="mn_PxFoot_icon">{icon}</span>
            <span className="mn_PxNav_label">{label}</span>
            {count != null ? <span className="mn_PxNav_count">{count}</span> : null}
            <ChevronRightIcon aria-hidden="true" />
        </button>
    );
    const quietTotal = quiet && quiet !== "error" ? quiet.total : null;
    const longTotal = long && long !== "error" ? long.total : null;
    const pickerLabel = page.kind === "week" && week ? weekLabel(week, now) : pageTitle(page, week, now);

    const detail = props.detail;
    if (detail != null && narrow)
        return (
            <div ref={host} className="mn_PxHost" data-layout={layout}>
                <div className="mn_PxDetail">{detail}</div>
            </div>
        );

    return (
        <div ref={host} className="mn_PxHost" data-layout={layout} data-side={detail != null ? "on" : undefined}>
            {phone ? (
                <div className="mn_PxBar">
                    {props.onBack ? (
                        <button
                            type="button"
                            className="mn_Back mn_PxBar_back"
                            aria-label="Back"
                            onClick={props.onBack}
                        >
                            <ChevronLeftIcon aria-hidden="true" />
                        </button>
                    ) : null}
                    <h1 className="mn_PageTitle mn_PxBar_title">Projects</h1>
                    <span className="mn_PxBar_count">{openProjects}</span>
                    <span className="mn_Spacer" />
                    <button
                        type="button"
                        className="mn_PxBar_pick"
                        aria-haspopup="dialog"
                        aria-expanded={picking}
                        aria-label="Choose a page"
                        onClick={() => setPicking(true)}
                    >
                        {pickerLabel}
                        <ChevronDownIcon aria-hidden="true" />
                    </button>
                </div>
            ) : null}
            <div className="mn_Px" style={{ "--mn-projects-side": `${split.width}px` } as React.CSSProperties}>
                {phone || (stacked && mainShown) ? null : sidebar}
                {!narrow && <ListSplitDivider split={split} label="Resize projects sidebar" />}
                {detail != null ? (
                    <div className="mn_PxDetail">{detail}</div>
                ) : stacked && !mainShown ? null : (
                    <section className="mn_PxMain" aria-label={pageTitle(page, week, now)}>
                        {stacked ? (
                            <button type="button" className="mn_Back mn_PxBack" onClick={() => setMainShown(false)}>
                                <ChevronLeftIcon aria-hidden="true" />
                                Back
                            </button>
                        ) : null}
                        <header className="mn_PxHead">
                            {phone && page.kind !== "all" ? null : (
                                <h1 className="mn_PageTitle">{pageTitle(page, week, now)}</h1>
                            )}
                            {week ? <span className="mn_PxHead_range">{weekRange(week)}</span> : null}
                            <span className="mn_Spacer" />
                            {page.kind === "week" || page.kind === "all" ? viewSwitch : null}
                            {stacked && (
                                <TrackerHeadStacked.Provider value={true}>
                                    <TrackerHeadArrows />
                                </TrackerHeadStacked.Provider>
                            )}
                        </header>
                        {body}
                        {phone && page.kind === "week" ? (
                            <div className="mn_PxFoot">
                                {footRow({ kind: "all" }, "All projects", openProjects, <ProjectsIcon />)}
                                <h3 className="mn_Section mn_PxSide_caption">Worth a look</h3>
                                {footRow({ kind: "quiet" }, "Went quiet", quietTotal, <ClockIcon />)}
                                {footRow({ kind: "long" }, "Open a long time", longTotal, <HourglassIcon />)}
                                {footRow({ kind: "finished" }, "Finished", null, <CheckMarkIcon />)}
                            </div>
                        ) : null}
                    </section>
                )}
            </div>
            {phone && picking ? (
                <div className="mn_PxSheet_scrim" onClick={() => setPicking(false)}>
                    <nav
                        className="mn_PxSheet"
                        role="dialog"
                        aria-modal="true"
                        aria-label="Projects"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="mn_PxSheet_head">
                            <h2 className="mn_PxSide_title">Projects</h2>
                            <span className="mn_Spacer" />
                            <button
                                type="button"
                                className="mn_IconButton"
                                aria-label="Close"
                                onClick={() => setPicking(false)}
                            >
                                <CloseIcon aria-hidden="true" />
                            </button>
                        </div>
                        {pages(false)}
                    </nav>
                </div>
            ) : null}
        </div>
    );
}
