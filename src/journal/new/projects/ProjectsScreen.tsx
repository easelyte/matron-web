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
import { ErrorView } from "../../error-view";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon, ProjectsIcon } from "../../icons";
import { SearchField } from "../../search-field";
import { isQuietMission, missionLastActivity, openMissionCount } from "../../tracker/project-summary";
import { filterProjects, filterTerms, missionMatches } from "../../tracker/projectsFilter";
import type {
    Grant,
    Mission,
    Project,
    SharedMission,
    TimelineFinishedPage,
    TimelineListRow,
    ProjectLook,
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
import {
    accessLabel,
    finishedShares,
    openShares,
    personLine,
    sharedActivity,
    sharedPeople,
    sharedProjects,
    sharedSummary,
    sharesFor,
    personName as sharedPeopleName,
    projectKey,
    personKey as sharedKeyOf,
    SHARED_TABS,
    SIDEBAR_PEOPLE,
    type SharedProjectGroup,
    type SharedTab,
} from "./shared";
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

export type ProjectsScreenAllProps = ProjectsScreenProps & SharedProps;

/**
 * Which shares the landing shows. `person`: null on Owner, Editor, Viewer and an unfiltered All
 * (which mixes the owners' projects in with the week's); EVERYONE or one person's key narrows All
 * to shares, grouped by person.
 */
export interface SharedView {
    tab: SharedTab;
    person: string | null;
}

export const EVERYONE = "*";

export interface SharedProps {
    /** GET /missions?scope=shared. Undefined or failed: no switch and no sidebar group. */
    shared?: Loaded<SharedMission[]>;
    sharedGrants?: Grant[];
    retryShares?: () => void;
    sharedView?: SharedView;
    onSharedView?: (view: SharedView) => void;
    /** A person's key: their sidebar row is marked (an open shared project of theirs). */
    sharedSelected?: string | null;
    onOpenSharedProject?: (key: string) => void;
    returnToSharedMission?: string;
    onOpenSharedMission?: (id: string) => void;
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
    look,
    mediaUrl,
}: {
    media: TimelineMedia | null;
    /** The project's emoji and colour, for a tile without a picture. */
    look: ProjectLook;
    mediaUrl?: (blobId: string) => Promise<string>;
}): React.ReactElement {
    const art = useRef<HTMLSpanElement>(null);
    const picture = media && isPicture(media.content_type);
    const src = useLazyMediaUrl(art, media && picture ? media.blob_id : null, mediaUrl);
    return (
        <span
            ref={art}
            className={`mn_PxArt${src ? "" : " mn_PxArt_empty"}`}
            data-project-colour={(!src && look.colour) || undefined}
            aria-hidden="true"
        >
            {src ? (
                <img src={src} alt="" loading="lazy" decoding="async" />
            ) : look.emoji ? (
                <span className="mn_PxArt_emoji">{look.emoji}</span>
            ) : (
                <ProjectsIcon />
            )}
            {media && !picture && media.name ? <span className="mn_PxArt_name">{media.name}</span> : null}
        </span>
    );
}

function Marks({ marks }: { marks: TimelineStory["marks"] }): React.ReactElement | null {
    const { for_you: forYou, done, next } = marks;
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
    look,
    view,
    mediaUrl,
    onOpen,
    children,
}: {
    title: string;
    media: TimelineMedia | null;
    look: ProjectLook;
    view: ProjectsView;
    mediaUrl?: (blobId: string) => Promise<string>;
    onOpen: () => void;
    children: React.ReactNode;
}): React.ReactElement {
    return (
        <button type="button" className={view === "tiles" ? "mn_PxCard" : "mn_PxRow"} onClick={onOpen}>
            <Media media={media} look={look} mediaUrl={mediaUrl} />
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
    sharedMission,
    onOpen,
}: {
    title: string;
    note?: string | null;
    trailing?: React.ReactNode;
    sharedMission?: string;
    onOpen: () => void;
}): React.ReactElement {
    return (
        <button type="button" className="mn_PxFlat" data-shared-mission={sharedMission} onClick={onOpen}>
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
                            look={project}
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

/** `own` with one of `extra` after each, the rest of either at the end. */
function interleave<T>(own: T[], extra: T[]): T[] {
    const out: T[] = [];
    for (let i = 0; i < Math.max(own.length, extra.length); i++) {
        if (i < own.length) out.push(own[i]);
        if (i < extra.length) out.push(extra[i]);
    }
    return out;
}

/** An owner's project on the landing: the same tile (or List row) as the user's own projects. */
function SharedCard({
    group,
    view,
    mediaUrl,
    onOpen,
}: {
    group: SharedProjectGroup;
    view: ProjectsView;
    mediaUrl?: (blobId: string) => Promise<string>;
    onOpen?: (key: string) => void;
}): React.ReactElement {
    return (
        <ProjectCard
            title={group.project.title}
            media={group.project.media}
            look={group.project}
            view={view}
            mediaUrl={mediaUrl}
            onOpen={() => onOpen?.(group.key)}
        >
            <span className="mn_PxCard_project">Shared by {group.personName}</span>
            {group.sentence ? (
                <span className="mn_PxCard_text">{snippetText(group.sentence)}</span>
            ) : group.grant && !group.open.length && !group.done.length ? (
                <span className="mn_PxCard_text">No missions yet</span>
            ) : null}
            <Marks marks={{ for_you: group.forYou, done: group.done.length, next: false }} />
        </ProjectCard>
    );
}

/** A shared mission as a row: its title, the Editor or Viewer tag, and who shared it. */
function SharedRow({
    mission,
    note,
    onOpen,
}: {
    mission: SharedMission;
    note: string | null;
    onOpen?: (id: string) => void;
}): React.ReactElement {
    return (
        <FlatRow
            title={mission.title}
            sharedMission={mission.id}
            note={note}
            trailing={
                <>
                    <span className="mn_StateTag">{accessLabel(mission)}</span>
                    <NeedsYouPill count={mission.state === "open" ? (mission.for_you ?? 0) : 0} />
                </>
            }
            onOpen={() => onOpen?.(mission.id)}
        />
    );
}

/** Editor, Viewer and a filtered All: the shares grouped by person, then Finished. */
function SharedLanding({
    rows,
    grants,
    looseProjects,
    view,
    now,
    mediaUrl,
    onOpenProject,
    onOpenMission,
}: {
    rows: SharedMission[];
    grants?: Grant[];
    looseProjects?: ReadonlySet<string>;
    view: ProjectsView;
    now: number;
    mediaUrl?: (blobId: string) => Promise<string>;
    onOpenProject?: (key: string) => void;
    onOpenMission?: (id: string) => void;
}): React.ReactElement {
    const people = sharedPeople(rows, grants, looseProjects);
    const finished = finishedShares(rows);
    return (
        <>
            {people.length === 0 && finished.length === 0 ? (
                <div className="mn_PxStatus mn_PxEmpty">
                    <b role="heading" aria-level={2}>
                        Nothing shared
                    </b>
                    <p>No one shares a mission with you here yet.</p>
                </div>
            ) : null}
            {people.map((person) => (
                <section key={person.key} aria-label={person.name} data-shared-person={person.key}>
                    <header className="mn_PxHead">
                        <h2 className="mn_PageTitle">{person.name}</h2>
                        <span className="mn_PxHead_range">{personLine(person)}</span>
                    </header>
                    {person.projects.length > 0 ? (
                        <div className={view === "tiles" ? "mn_PxGrid" : "mn_PxList"}>
                            {person.projects.map((group) => (
                                <SharedCard
                                    key={group.key}
                                    group={group}
                                    view={view}
                                    mediaUrl={mediaUrl}
                                    onOpen={onOpenProject}
                                />
                            ))}
                        </div>
                    ) : null}
                    {person.loose.length > 0 ? (
                        <div className="mn_PxList">
                            {person.loose.map((mission) => (
                                <SharedRow
                                    key={mission.id}
                                    mission={mission}
                                    note={movedAgo(sharedActivity(mission), now)}
                                    onOpen={onOpenMission}
                                />
                            ))}
                        </div>
                    ) : null}
                </section>
            ))}
            {finished.length > 0 ? (
                <section aria-label="Finished" data-shared-finished="">
                    <h3 className="mn_Section mn_PxSection">Finished</h3>
                    <div className="mn_PxList">
                        {finished.map((mission) => (
                            <SharedRow
                                key={mission.id}
                                mission={mission}
                                note={[
                                    `Shared by ${sharedPeopleName(mission)}`,
                                    finishedAgo(mission.closed_at ?? mission.updated_at, now),
                                ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                onOpen={onOpenMission}
                            />
                        ))}
                    </div>
                </section>
            ) : null}
        </>
    );
}

export function ProjectsScreen(props: ProjectsScreenAllProps): React.ReactElement {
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
    // Shared tabs follow the weekly pages' Tiles or List.
    const allPage = page.kind === "all" && !(props.sharedView && props.sharedView.tab !== "owner");
    const view = allPage ? allView : weekView;
    const setView = (next: ProjectsView): void => {
        const destination = allPage ? "all" : "week";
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
    const returning = props.returnToSharedMission;
    useEffect(() => {
        if (!returning || !host.current) return;
        const row = [...host.current.querySelectorAll<HTMLElement>("[data-shared-mission]")].find(
            (element) => element.dataset.sharedMission === returning,
        );
        const heading = host.current.querySelector<HTMLElement>(
            '.mn_PjBody h1, .mn_PxMain .mn_PageTitle, .mn_PxMain [role="heading"], .mn_PxMain h3, .mn_PxBar_title',
        );
        const active = document.activeElement;
        if (active !== document.body && !(row && active === heading)) return;
        if (heading) heading.tabIndex = -1;
        (row ?? heading ?? host.current.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'))?.focus({
            preventScroll: true,
        });
    }, [returning, props.shared]);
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

    // Shared with you: the landing's switch, the sidebar group and the shares a tab shows.
    const sharedRows = Array.isArray(props.shared) ? props.shared : [];
    const hasShares = sharedRows.length > 0 || !!props.sharedGrants?.length;
    // The switch stays when nothing is shared (or the journal cannot say): Editor then reads
    // "Nothing shared" rather than the landing jumping when a share comes or goes.
    const roles = props.onSharedView != null;
    const sharedView: SharedView = roles
        ? (props.sharedView ?? { tab: "owner", person: null })
        : { tab: "owner", person: null };
    const sharedPage =
        sharedView.tab === "editor" ||
        sharedView.tab === "viewer" ||
        (sharedView.tab === "all" && sharedView.person != null);
    const setShared = (next: SharedView): void => {
        props.onSharedView?.(next);
        setPicking(false);
        setMainShown(true);
    };
    const [sharedOpen, setSharedOpen] = useState(true);
    const people = useMemo(() => sharedPeople(sharedRows, props.sharedGrants), [sharedRows, props.sharedGrants]);

    const go = (next: ProjectsPage): void => {
        onPage(next);
        setPicking(false);
        setMainShown(true);
    };

    const navRow = (target: ProjectsPage, label: string, count?: number | null, icon?: React.ReactNode) => (
        <button
            type="button"
            className={`mn_PxNav${props.detail == null && !sharedPage && samePage(page, target) ? " mn_PxNav_on" : ""}`}
            aria-current={props.detail == null && !sharedPage && samePage(page, target) ? "page" : undefined}
            onClick={() => go(target)}
        >
            {icon ? <span className="mn_PxNav_icon">{icon}</span> : null}
            <span className="mn_PxNav_label">{label}</span>
            {count != null ? <span className="mn_PxNav_count">{count}</span> : null}
        </button>
    );

    // The sidebar's Shared with you: built like a week, its rows the top people, then Show all.
    const everyoneOn = props.detail == null && sharedView.tab === "all" && sharedView.person === EVERYONE;
    const sharedGroup = hasShares ? (
        <div className="mn_PxWeek" data-shared-group="">
            <div className="mn_PxWeek_row">
                <button
                    type="button"
                    className={`mn_PxDisc${sharedOpen ? " mn_PxDisc_open" : ""}`}
                    aria-label={`${sharedOpen ? "Hide" : "Show"} the people who share with you`}
                    aria-expanded={sharedOpen}
                    onClick={() => setSharedOpen((value) => !value)}
                >
                    <ChevronRightIcon aria-hidden="true" />
                </button>
                <button
                    type="button"
                    className={`mn_PxNav${everyoneOn ? " mn_PxNav_on" : ""}`}
                    aria-current={everyoneOn ? "page" : undefined}
                    onClick={() => setShared({ tab: "all", person: EVERYONE })}
                >
                    <span className="mn_PxNav_label">Shared with you</span>
                    <span className="mn_PxNav_count">{openShares(sharedRows)}</span>
                </button>
            </div>
            {sharedOpen ? (
                <div className="mn_PxWeek_projects">
                    {people.slice(0, SIDEBAR_PEOPLE).map((person) => {
                        const on =
                            props.detail == null
                                ? sharedView.tab === "all" && sharedView.person === person.key
                                : props.sharedSelected === person.key;
                        return (
                            <button
                                key={person.key}
                                type="button"
                                className={`mn_PxSideProject${on ? " mn_PxSideProject_on" : ""}`}
                                aria-current={on ? "page" : undefined}
                                onClick={() => setShared({ tab: "all", person: person.key })}
                            >
                                <span className="mn_PxSideProject_title">{person.name}</span>
                                {person.forYou ? (
                                    <span className="mn_PxSideProject_need" title="Needs you">
                                        {person.forYou}
                                    </span>
                                ) : null}
                            </button>
                        );
                    })}
                    <button
                        type="button"
                        className="mn_PxSideProject"
                        onClick={() => setShared({ tab: "all", person: EVERYONE })}
                    >
                        <span className="mn_PxSideProject_title">Show all ({openShares(sharedRows)})</span>
                    </button>
                </div>
            ) : null}
        </div>
    ) : null;

    const openProjects = projects.filter((project) => project.state === "open").length;
    // The pages, as the sidebar lists them (with each week's projects) and as the narrow picker does.
    const pages = (wide: boolean): React.ReactElement => (
        <>
            {weeks === undefined || weeks === "error" ? <Status loaded={weeks} onRetry={onRetry} /> : null}
            {weekList.map((week, index) => {
                const shares = wide && index === 0 ? sharedGroup : null;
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
                    <React.Fragment key={week.week}>
                        <div className="mn_PxWeek">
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
                        {shares}
                    </React.Fragment>
                );
            })}
            {wide && weekList.length === 0 ? sharedGroup : null}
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

    // Owner · Editor · Viewer · All: the same switch as Tiles | List, on the landing and the shares.
    const tabSwitch =
        roles && (page.kind === "week" || sharedPage) ? (
            <div className="mn_PxHead">
                <div className="mn_Seg mn_PxRoles" role="tablist" aria-label="Projects by role">
                    {SHARED_TABS.map(({ id, label }) => (
                        <button
                            key={id}
                            type="button"
                            role="tab"
                            aria-selected={sharedView.tab === id}
                            className={`mn_Seg_item${sharedView.tab === id ? " mn_Seg_item_on" : ""}`}
                            onClick={() => setShared({ tab: id, person: null })}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            </div>
        ) : null;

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

    // All, unfiltered: the owners' projects among the week's own.
    const mixed =
        sharedView.tab === "all" && !sharedPage
            ? [...sharedProjects(sharedRows, props.sharedGrants).values()]
                  .filter((group) => group.grant || group.open.length > 0)
                  .sort((a, b) => b.latest - a.latest)
            : [];
    const sharedCard = (group: SharedProjectGroup): React.ReactElement => (
        <SharedCard key={group.key} group={group} view={view} mediaUrl={mediaUrl} onOpen={props.onOpenSharedProject} />
    );
    const sharedPerson =
        sharedView.person && sharedView.person !== EVERYONE
            ? (people.find((person) => person.key === sharedView.person) ??
              (() => {
                  const mission = sharedRows.find((row) => sharedKeyOf(row) === sharedView.person);
                  return mission ? { key: sharedView.person, name: sharedPeopleName(mission) } : undefined;
              })())
            : undefined;
    const filterPerson = sharedView.person === EVERYONE ? null : sharedView.person;
    const sharedGrants = props.sharedGrants?.filter(
        (grant) =>
            (sharedView.tab === "all" || grant.level === (sharedView.tab === "editor" ? "contribute" : "read")) &&
            (!filterPerson || sharedKeyOf(grant) === filterPerson),
    );
    const sharedShown = sharedPage ? sharesFor(sharedRows, sharedView.tab, filterPerson, sharedGrants) : [];

    let body: React.ReactNode;
    if (sharedPage) {
        body =
            props.retryShares && props.shared === "error" && !sharedGrants?.length ? null : (
                <SharedLanding
                    rows={sharedShown}
                    grants={sharedGrants}
                    looseProjects={
                        new Set(
                            props.sharedGrants?.flatMap((grant) =>
                                grant.project && !sharedGrants?.includes(grant)
                                    ? [projectKey(sharedKeyOf(grant), grant.project.id)]
                                    : [],
                            ),
                        )
                    }
                    view={view}
                    now={now}
                    mediaUrl={mediaUrl}
                    onOpenProject={props.onOpenSharedProject}
                    onOpenMission={props.onOpenSharedMission}
                />
            );
    } else if (page.kind === "week") {
        if (weekData === undefined || weekData === "error")
            body = <Status loaded={weekData} onRetry={() => onLoadWeek(page.week)} />;
        else if (weekData.stories.length === 0 && weekData.also.length === 0 && mixed.length === 0)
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
                        {interleave(
                            weekData.stories.map((story) => (
                                <ProjectCard
                                    key={story.project.id}
                                    title={story.title?.trim() || story.project.title}
                                    media={story.media}
                                    // The week is a copy; the project's own row has its look as it is now.
                                    look={projects.find(({ id }) => id === story.project.id) ?? story.project}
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
                                    <Marks marks={story.marks} />
                                </ProjectCard>
                            )),
                            mixed.map(sharedCard),
                        )}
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
                    <section
                        className="mn_PxMain"
                        aria-label={
                            sharedPage
                                ? sharedView.tab === "all"
                                    ? "Shared with you"
                                    : SHARED_TABS.find((tab) => tab.id === sharedView.tab)?.label
                                : pageTitle(page, week, now)
                        }
                    >
                        {stacked ? (
                            <button type="button" className="mn_Back mn_PxBack" onClick={() => setMainShown(false)}>
                                <ChevronLeftIcon aria-hidden="true" />
                                Back
                            </button>
                        ) : null}
                        {tabSwitch}
                        {sharedPage ? (
                            <header className="mn_PxHead">
                                {sharedView.tab === "all" ? (
                                    <h1 className="mn_PageTitle">
                                        {sharedPerson ? `Shared by ${sharedPerson.name}` : "Shared with you"}
                                    </h1>
                                ) : null}
                                <span className="mn_PxHead_range">
                                    {sharedSummary(sharedShown, sharedView.tab, sharedGrants)}
                                </span>
                                {sharedPerson ? (
                                    <button
                                        type="button"
                                        className="mn_TextButton"
                                        onClick={() => setShared({ tab: "all", person: EVERYONE })}
                                    >
                                        Everyone
                                    </button>
                                ) : null}
                                <span className="mn_Spacer" />
                                {viewSwitch}
                            </header>
                        ) : (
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
                        )}
                        {props.retryShares && sharedView.tab !== "owner" && <ErrorView retry={props.retryShares} />}
                        {body}
                        {phone && page.kind === "week" && !sharedPage ? (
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
