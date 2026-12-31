/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Tracker pane — the main-region surface (Phase 3 renders it alongside the Files pane and the
 * conversation view, one at a time). A header with a Projects/For you segmented switch and a close
 * button; the body follows the store's selection precedence: an open item detail wins, then an open
 * mission detail, then the list for the active view. Loads are issued from effects and the data is
 * store-resident, so WS invalidation keeps every surface live. Presentational composition only —
 * all fetching + mutation lives on the client.
 */

import { isPeopleChatConsent } from "./format";
import { ErrorView } from "../error-view";
import React, { lazy, Suspense, useEffect, useRef } from "react";

import type { MatronJournalClient } from "../client";
import { NewSearchScreen } from "../deferred-ui";
import { CloseIcon } from "../icons";
import { useLook } from "../look";
import { useTasksLook } from "../tasks-look";
import { ForYouMount } from "../new/for-you/ForYouMount";
import { ShellHistoryArrows, TrackerHeadHost } from "../new/shell/HistoryArrows";
import { SHELL_PHONE_MAX, useWindowAtMost } from "../new/shell/shell-layout";
import { MissionMount } from "../new/mission/MissionMount";
import { ProjectMount } from "../new/project/ProjectMount";
import { ProjectsMount } from "../deferred-ui";
import type { ClientState, Memory, TrackerItem } from "../types";
import { BriefingDetail, LatestBriefingCard } from "./BriefingCard";
import { DetailVariantContext } from "./detail-variant";
import { ItemDetail } from "./ItemDetail";
import { ItemSkin } from "./ItemSkin";
import { ItemsInbox } from "./ItemsInbox";
import { MemoriesList } from "./MemoriesList";
import { MemoryDetail } from "./MemoryDetail";
import { scopeSuggestions } from "./memory-scope";
import { MissionDetail } from "./MissionDetail";
import { MissionLoadError } from "./MissionLoadError";
import { MissionsList } from "./MissionsList";
import { ProjectPage } from "./ProjectPage";
import { loadedAgo } from "./offline";
import { ProjectsDashboard } from "./ProjectsDashboard";
import { SearchPage } from "./SearchPage";
import "./tracker-pane.pcss";

if (process.env.MATRON_FIXTURES !== "false") require("./legacy-tracker.pcss");

// The client loads the feed helpers through the same deferred entry as the project page.
export { appendFeedPage, kindsWithMore } from "./projectActivity";

// The new Memories screen loads only when its look is on, so the current look never fetches it.
const DocsMount = lazy(() => import("../new/docs/page/DocsMount"));
const MemoriesMount = lazy(() => import("../new/memories/MemoriesMount"));

export function TrackerPane({
    client,
    state,
    visible = true,
}: {
    client: MatronJournalClient;
    state: ClientState;
    visible?: boolean;
}): React.ReactElement {
    const view = state.trackerView?.view ?? "inbox";
    const selectedItemId = state.trackerView?.selectedItemId;
    const peopleChatEnabled = state.peopleChatEnabled;
    const inboxVisible = (item: TrackerItem): boolean =>
        peopleChatEnabled === true || !isPeopleChatConsent(item.consent);
    const selectedMissionId = state.trackerView?.selectedMissionId;
    const selectedMemoryName = state.trackerView?.selectedMemoryName;
    const selectedProjectId = state.trackerView?.selectedProjectId;
    const briefingOpen = state.trackerView?.briefingOpen === true;
    // For you in the new look replaces the inbox list (and shows the opened item beside it).
    const forYouLook = useLook("for-you");
    // The open memory as last seen in the list, for an editor whose memory is deleted elsewhere.
    const lastMemory = useRef<Memory | null>(null);
    // Memories in the new look replaces the whole Memories view: the list, the open memory and its editor.
    const memoriesLook = useLook("memories");
    // Search in the new look replaces the Search page; its code loads only when it is switched on.
    const searchLook = useLook("search");
    const newSearch = searchLook === "new" && view === "search";
    // In the new frame the rail (or the phone's tab bar) is the way between Projects, For you,
    // Memories and Search, so the new For you, Memories and Search have no tracker bar above them:
    // each screen's own header carries its title and, in the installed window, Back and Forward (SH-8).
    const newShell = useLook("shell") === "new";
    // A selected item can keep its project as the Back destination.
    const forYouHostsDetail =
        forYouLook === "new" && view === "inbox" && (selectedProjectId == null || selectedItemId == null);
    const screenOwnsTop =
        newShell &&
        (forYouHostsDetail || view === "docs" || (memoriesLook === "new" && view === "memories") || newSearch);
    // The fixture look switch can still show the legacy mission or project page.
    const missionLook = useLook("mission");
    const projectsLook = useLook("projects");
    // The new tasks look (the app provides the `new` variant while it is on): the item detail and
    // the briefing wear the item skin here, except inside the new For you, which wraps its own.
    const phone = useWindowAtMost(SHELL_PHONE_MAX) && window.innerWidth <= SHELL_PHONE_MAX;
    const phoneForYou = phone && forYouHostsDetail;
    const tasksLook = useTasksLook();
    const itemSkin = tasksLook && !forYouHostsDetail;
    const skinned = (detail: React.ReactElement): React.ReactElement =>
        itemSkin ? <ItemSkin>{detail}</ItemSkin> : detail;

    // Opening the pane primes both list views so the sidebar badges + either tab are ready. The
    // Memories tab reads neither list, so it does not fetch them (the inbox walk can be many pages).
    // Prime once per pane open: leaving Memories later does not refetch what is already loaded.
    const memoriesView = view === "memories" || view === "docs";
    const primedFor = useRef<unknown>(undefined);
    useEffect(() => {
        if (memoriesView || primedFor.current === client) return;
        primedFor.current = client;
        void client.loadMissions();
        void client.loadInbox();
    }, [client, memoriesView]);

    useEffect(() => {
        // A generic link has already read its item before selecting it.
        if (selectedItemId != null && state.trackerItem?.item.num !== selectedItemId)
            void client.loadItem(selectedItemId);
    }, [client, selectedItemId]);

    useEffect(() => {
        if (selectedMissionId != null) void client.loadMission(selectedMissionId);
    }, [client, selectedMissionId]);

    // Projects (unify step 7): the "missions" view is the Projects dashboard and project pages.
    // Reloads on entering the view and on every return to the dashboard, so its counts are fresh.
    const onProjectsDashboard = selectedProjectId == null;
    useEffect(() => {
        if (view === "missions" && onProjectsDashboard) void client.loadProjects();
    }, [client, view, onProjectsDashboard]);

    useEffect(() => {
        if (selectedProjectId != null) void client.loadProject(selectedProjectId);
    }, [client, selectedProjectId]);

    // Memories load only when their tab is shown: against a journal that predates /memories the
    // list 404s, and that must not put an error banner on the inbox and missions tabs.
    useEffect(() => {
        if (view === "memories") void client.loadMemories();
    }, [client, view]);

    // The Coordinator's latest briefing heads the Projects dashboard; like the projects it loads on
    // entering the view and on every return to the dashboard. A journal without briefings 404s,
    // which hides the card without a banner.
    useEffect(() => {
        if (view === "missions" && onProjectsDashboard) void client.loadBriefing();
    }, [client, view, onProjectsDashboard]);

    // The view switch (and the detail back buttons) clear any open detail selection; null clears a
    // selected id explicitly, in one view update.
    const switchView = (next: "missions" | "inbox" | "memories"): void =>
        client.openTrackerView({ view: next, itemId: null, missionId: null, memoryName: null, projectId: null });
    // A mission or item opened from a project returns to that project; otherwise to its list. The
    // project id is unchanged, so the selection effect will not reload it: reload here, or a mission
    // just closed or an item just answered would still show as open on the project page.
    const backToProject = (num: number): void => {
        client.openTrackerProject(num);
        void client.loadProject(num);
    };
    const backFromProjectChild = (num: number): void => {
        const section = state.trackerView?.projectSection;
        if (!section) return backToProject(num);
        client.openTrackerProject(num, section);
        void client.loadProject(num);
    };
    const backFromMission = (): void =>
        selectedProjectId != null ? backFromProjectChild(selectedProjectId) : switchView("missions");
    const backFromItem = (): void =>
        selectedProjectId != null ? backFromProjectChild(selectedProjectId) : switchView("inbox");

    // Did the last load of the selected item fail? The error is keyed to the item, so a failure
    // for an earlier selection never shows against this one.
    // A question that needs the approval key is on screen: learn where this browser's passkey
    // stands, if nothing has read it yet.
    const shownItem = state.trackerItem;
    const asksForKey =
        !!shownItem && (shownItem.item.step_up === true || shownItem.comments.some((entry) => entry.step_up === true));
    const passkeyKnown = state.passkey !== undefined;
    useEffect(() => {
        if (asksForKey && !passkeyKnown) void client.loadApprovalKeys();
    }, [asksForKey, passkeyKnown, client]);
    const selectedItemLoadFailed = selectedItemId != null && state.itemLoadError?.id === String(selectedItemId);
    const itemDetail = shownItem && shownItem.item.num === selectedItemId ? shownItem : undefined;
    // The inbox already has the item's header. Keep it on screen while the thread loads.
    const previewItem =
        phoneForYou && !itemDetail && !selectedItemLoadFailed && selectedItemId != null
            ? (state.inboxItems?.find((item) => item.num === selectedItemId) ??
              state.inboxDone?.items.find((item) => item.num === selectedItemId))
            : undefined;
    const retryItem = (): void => {
        if (selectedItemId != null) void client.loadItem(selectedItemId);
    };
    // Same for the selected mission: without a keyed error a failed GET /missions/:id left the
    // list on screen and MissionDetail's own retry branch unreachable.
    const selectedMissionLoadFailed =
        selectedMissionId != null && state.missionLoadError?.id === String(selectedMissionId);
    const retryMission = (): void => {
        if (selectedMissionId != null) void client.loadMission(selectedMissionId);
    };

    // The shown mission's project, for its breadcrumb: from the projects list, or the project page
    // it was opened from. Unknown until one of them is loaded (the effect below loads the list). A
    // mission row without project_num (an older journal) opened from a project page is in that one.
    const shownMission =
        view === "missions" && state.trackerMission?.mission?.num === selectedMissionId
            ? state.trackerMission?.mission
            : undefined;
    const missionProjectNum = shownMission ? (shownMission.project_num ?? selectedProjectId ?? null) : null;
    const missionProject =
        missionProjectNum == null
            ? null
            : (state.projects?.find((project) => project.num === missionProjectNum) ??
              (state.trackerProject?.project.num === missionProjectNum ? state.trackerProject.project : null));
    const missionProjectKnown = missionProjectNum == null || missionProject != null;
    const projectsLoaded = state.projects !== undefined;
    // A project or mission page opened straight from a link needs the list too: its move and merge
    // choices are the open projects.
    const filingTargetsWanted =
        view === "missions" && !state.projectsUnsupported && (selectedProjectId != null || selectedMissionId != null);
    const projectsWanted = !missionProjectKnown || filingTargetsWanted;
    useEffect(() => {
        if (projectsWanted && !projectsLoaded) void client.loadProjects();
    }, [client, projectsWanted, projectsLoaded]);
    const moveMission = (missionId: string, projectId: string): Promise<string | null> =>
        client.moveTrackerMission(missionId, projectId);

    const newMissionShown =
        missionLook !== "current" &&
        view === "missions" &&
        selectedMissionId != null &&
        state.trackerMission?.mission?.num === selectedMissionId;
    const newProjectShown =
        projectsLook === "new" &&
        view === "missions" &&
        selectedMissionId == null &&
        selectedProjectId != null &&
        !state.projectsUnsupported &&
        state.trackerProject?.project.num === selectedProjectId;

    const newProjectsShown =
        (process.env.MATRON_FIXTURES === "false" || projectsLook === "new") &&
        view === "missions" &&
        selectedMissionId == null &&
        selectedProjectId == null &&
        !state.projectsUnsupported;

    // The Projects sidebar stays beside a new-look mission or project page when Projects is new too.
    const sideShown = projectsLook === "new" && !state.projectsUnsupported && (newMissionShown || newProjectShown);

    const body = ((): React.ReactElement => {
        if (newSearch) return <NewSearchScreen client={client} state={state} />;
        if (process.env.MATRON_FIXTURES !== "false" && view === "search")
            return <SearchPage client={client} state={state} />;
        // A lookup may have succeeded earlier in the session, but the record can become
        // inaccessible before its detail is read. Never make that look like a network failure.
        const unavailable =
            view === "inbox" && selectedItemLoadFailed && state.itemLoadError?.notFound
                ? selectedItemId
                : view === "missions" && selectedMissionLoadFailed && state.missionLoadError?.notFound
                  ? selectedMissionId
                  : view === "missions" &&
                      selectedMissionId == null &&
                      state.projectLoadError?.id === String(selectedProjectId) &&
                      state.projectLoadError.notFound
                    ? selectedProjectId
                    : undefined;
        if (unavailable != null) {
            return (
                <div className="mj_TrackerEmpty" role="alert">
                    <p className="mj_TrackerEmpty_title">Not found</p>
                    <p>#{unavailable} isn't an item, mission or project you can see.</p>
                    <button
                        type="button"
                        className="mj_TrackerTextButton"
                        onClick={
                            view === "inbox"
                                ? backFromItem
                                : selectedMissionId != null
                                  ? backFromMission
                                  : () => switchView("missions")
                        }
                    >
                        Back
                    </button>
                </div>
            );
        }
        // A refresh failure keeps the record and offers a retry beside the thread. On a
        // phone the notice goes below the title so an offline read keeps the same header.
        const item = itemDetail?.item ?? previewItem;
        if (view === "inbox" && item) {
            const staleNotice = selectedItemLoadFailed ? (
                <div className="mj_TrackerStaleNotice" role="status">
                    {state.trackerItemLoadedAt === undefined
                        ? "Couldn't refresh this item, so it may be out of date."
                        : `Couldn't refresh this item. Showing what was loaded ${loadedAgo(state.trackerItemLoadedAt)} ago.`}{" "}
                    <button type="button" className="mj_TrackerTextButton" onClick={retryItem}>
                        Retry
                    </button>
                </div>
            ) : null;
            return (
                <>
                    {phoneForYou ? null : staleNotice}
                    {skinned(
                        <ItemDetail
                            item={item}
                            comments={itemDetail?.comments ?? []}
                            client={client}
                            onBack={backFromItem}
                            openAtLatest={forYouHostsDetail && !!itemDetail && !(phoneForYou && selectedItemLoadFailed)}
                            loading={!itemDetail}
                            refreshNotice={phoneForYou ? staleNotice : undefined}
                            session={state.session}
                            passkey={state.passkey}
                            passkeyRefusedItems={state.passkeyRefusedItems}
                            passkeyBusy={state.passkeyBusy === true}
                        />,
                    )}
                </>
            );
        }
        // The selected item's load failed with nothing loaded to show. Re-tapping its inbox row
        // would not reload it (the selection doesn't change), so say so here and offer a retry.
        if (view === "inbox" && selectedItemLoadFailed) {
            if (forYouHostsDetail) return <ErrorView retry={retryItem} connection={!state.itemLoadError?.server} />;
            return (
                <div className="mj_TrackerEmpty" role="status">
                    <p className="mj_TrackerEmpty_title">Couldn't load this item</p>
                    <button type="button" className="mj_TrackerTextButton" onClick={retryItem}>
                        Retry
                    </button>
                    <button type="button" className="mj_TrackerTextButton" onClick={() => switchView("inbox")}>
                        Back to For you
                    </button>
                </div>
            );
        }
        if (
            view === "missions" &&
            selectedMissionId != null &&
            state.trackerMission &&
            state.trackerMission.mission?.num === selectedMissionId
        ) {
            return (
                <>
                    {selectedMissionLoadFailed ? (
                        <div className="mj_TrackerStaleNotice" role="status">
                            Couldn't refresh this mission, so it may be out of date.{" "}
                            <button type="button" className="mj_TrackerTextButton" onClick={retryMission}>
                                Retry
                            </button>
                        </div>
                    ) : null}
                    {process.env.MATRON_FIXTURES === "false" || missionLook !== "current" ? (
                        <MissionMount
                            client={client}
                            detail={state.trackerMission}
                            project={state.projectsUnsupported ? null : missionProject}
                            projects={state.projectsUnsupported ? undefined : state.projects}
                            onBack={backFromMission}
                            onOpenProject={backToProject}
                        />
                    ) : (
                        <MissionDetail
                            detail={state.trackerMission}
                            client={client}
                            agents={state.agents}
                            project={state.projectsUnsupported ? null : missionProject}
                            rootLabel={state.projectsUnsupported ? "Missions" : "Projects"}
                            onOpenItem={(num) => client.openTrackerItem(num)}
                            onBack={backFromMission}
                            onOpenRoot={() => switchView("missions")}
                            onOpenProject={backToProject}
                            projects={state.projectsUnsupported ? undefined : state.projects}
                        />
                    )}
                </>
            );
        }
        if (view === "missions" && selectedMissionLoadFailed) {
            return <MissionLoadError onBack={backFromMission} onRetry={retryMission} />;
        }
        // The latest briefing, opened in full from its card at the top of the Projects dashboard.
        const openBriefing = state.briefing?.latest?.briefing;
        if (view === "missions" && briefingOpen && openBriefing) {
            return skinned(
                <BriefingDetail briefing={openBriefing} client={client} onBack={() => client.closeBriefing()} />,
            );
        }
        // The memories view: the editor for the selected name ("" = a new memory) once the list is
        // loaded, else the list. A name that is no longer in the list (deleted elsewhere) falls back
        // to the list rather than an editor bound to a stale record.
        if (
            process.env.MATRON_FIXTURES !== "false" &&
            view === "memories" &&
            selectedMemoryName !== undefined &&
            state.memories !== undefined
        ) {
            const found = selectedMemoryName === "" ? null : state.memories.find((m) => m.name === selectedMemoryName);
            // Deleted elsewhere while its editor is open: the editor stays, saying so, so no edit is
            // lost (a save creates it again).
            const kept = lastMemory.current?.name === selectedMemoryName ? lastMemory.current : undefined;
            const memory = found === undefined ? kept : found;
            if (found) lastMemory.current = found;
            if (memory !== undefined) {
                return (
                    <MemoryDetail
                        key={selectedMemoryName}
                        memory={memory}
                        gone={found === undefined}
                        client={client}
                        onBack={() => client.closeTrackerMemory()}
                        suggestions={scopeSuggestions(
                            state.memories,
                            (state.agents ?? []).map((agent) => agent.name),
                        )}
                    />
                );
            }
        }
        // Until a list's first load lands there is nothing to reason over: an empty list would read
        // as a false "No missions yet" / "Nothing needs you". A failed load says so and offers a retry;
        // each list has its own error for this, since any other tracker load clears the shared banner.
        // Keep the list out of the way while the selected mission or project item loads.
        if (
            (view === "missions" && selectedMissionId != null) ||
            (view === "inbox" && forYouLook === "new" && !forYouHostsDetail && selectedItemId != null)
        ) {
            return (
                <div className="mj_TrackerEmpty" role="status">
                    <p className="mj_TrackerEmpty_title">Loading…</p>
                </div>
            );
        }
        const projectsMode = !state.projectsUnsupported;
        if (view === "missions" && projectsMode && selectedProjectId != null) {
            if (state.trackerProject && state.trackerProject.project.num === selectedProjectId) {
                // A failed refresh keeps the last good page but says so, as the item detail does.
                return (
                    <>
                        {process.env.MATRON_FIXTURES !== "false" &&
                        projectsLook !== "new" &&
                        state.projectLoadError?.id === String(selectedProjectId) ? (
                            <div className="mj_TrackerStaleNotice" role="status">
                                Couldn't refresh this project, so it may be out of date.{" "}
                                <button
                                    type="button"
                                    className="mj_TrackerTextButton"
                                    onClick={() => void client.loadProject(selectedProjectId)}
                                >
                                    Retry
                                </button>
                            </div>
                        ) : null}
                        {process.env.MATRON_FIXTURES === "false" || projectsLook === "new" ? (
                            <ProjectMount
                                client={client}
                                detail={state.trackerProject}
                                section={state.trackerView?.projectSection}
                                session={state.session}
                                retryStatus={
                                    state.projectLoadError?.id === String(selectedProjectId)
                                        ? () => void client.loadProject(selectedProjectId)
                                        : undefined
                                }
                                projects={state.projects}
                                missions={state.missions}
                                missionsError={state.missionsError}
                                loadingMore={!!state.trackerProjectFeedLoading}
                                onBack={() => switchView("missions")}
                            />
                        ) : (
                            <ProjectPage
                                detail={state.trackerProject}
                                loadingMore={!!state.trackerProjectFeedLoading}
                                onBack={() => switchView("missions")}
                                onOpenMission={(num) => client.openTrackerView({ view: "missions", missionId: num })}
                                onOpenItem={(num) => client.openTrackerItem(num, { keepProject: true })}
                                onLoadMore={() => void client.loadMoreProjectActivity()}
                                projects={state.projects}
                                onMerge={(projectId, intoId) => client.mergeTrackerProject(projectId, intoId)}
                                onMoveMission={moveMission}
                            />
                        )}
                    </>
                );
            }
            return state.projectLoadError?.id === String(selectedProjectId) ? (
                <div className="mj_TrackerEmpty" role="status">
                    <p className="mj_TrackerEmpty_title">Couldn't load this project</p>
                    <button
                        type="button"
                        className="mj_TrackerTextButton"
                        onClick={() => void client.loadProject(selectedProjectId)}
                    >
                        Retry
                    </button>
                    <button type="button" className="mj_TrackerTextButton" onClick={() => switchView("missions")}>
                        Back to projects
                    </button>
                </div>
            ) : (
                <div className="mj_TrackerEmpty" role="status">
                    <p className="mj_TrackerEmpty_title">Loading…</p>
                </div>
            );
        }
        // The briefing card heads the Projects dashboard whatever the list's own load state. Above
        // a list still loading (or failed), or the legacy missions list, it carries the
        // dashboard's inset itself.
        const briefingCard = (standalone: boolean): React.ReactElement | null =>
            process.env.MATRON_FIXTURES === "false" || view === "missions" ? (
                <div className={`mj_BriefingCardSlot${standalone ? " mj_BriefingCardSlot_standalone" : ""}`}>
                    <LatestBriefingCard client={client} briefing={state.briefing} />
                </div>
            ) : null;
        // Projects in the new look: the weekly timeline, which loads on its own. All projects in it
        // uses the projects list as far as loaded.
        if (newProjectsShown) {
            return (
                <ProjectsMount
                    client={client}
                    projects={state.projects ?? []}
                    missions={state.missions ?? []}
                    header={briefingCard(false)}
                />
            );
        }
        // A released build reaches the list fallback only on a journal without Projects.
        if (process.env.MATRON_FIXTURES === "false" && view !== "missions") return <></>;
        const list =
            process.env.MATRON_FIXTURES === "false" || (view === "missions" && !projectsMode)
                ? {
                      loaded: state.missions,
                      error: state.missionsError,
                      noun: "missions",
                      reload: () => client.loadMissions(),
                  }
                : view === "missions"
                  ? {
                        // The dashboard also lists unfiled missions, so with no project cards it would
                        // read "No projects yet" until missions land: then wait for them (or their failure).
                        loaded:
                            state.projects?.length === 0 && state.missions === undefined && !state.missionsError
                                ? undefined
                                : state.projects,
                        error: state.projectsError,
                        noun: "projects",
                        reload: () => client.loadProjects(),
                    }
                  : view === "memories"
                    ? {
                          loaded: state.memories,
                          error: state.memoriesError,
                          noun: "memories",
                          reload: () => client.loadMemories(),
                      }
                    : {
                          loaded: state.inboxItems,
                          error: state.inboxError,
                          noun: "the inbox",
                          reload: () => client.loadInbox(),
                      };
        if (list.loaded === undefined) {
            return (
                <>
                    {briefingCard(true)}
                    {list.error ? (
                        <div className="mj_TrackerEmpty" role="status">
                            <p className="mj_TrackerEmpty_title">Couldn't load {list.noun}</p>
                            <button type="button" className="mj_TrackerTextButton" onClick={() => void list.reload()}>
                                Retry
                            </button>
                        </div>
                    ) : (
                        <div className="mj_TrackerEmpty" role="status">
                            <p className="mj_TrackerEmpty_title">Loading…</p>
                        </div>
                    )}
                </>
            );
        }
        // A failed refresh keeps the loaded list (loaders never clear data on failure). Its own error
        // outlives the shared banner, which any other tracker load clears, so say the list may be
        // out of date and offer a retry; otherwise an empty list would read as current.
        const staleNotice = list.error ? (
            <div className="mj_TrackerStaleNotice" role="status">
                {process.env.MATRON_FIXTURES !== "false" && view === "inbox" && state.inboxLoadedAt !== undefined
                    ? `Couldn't refresh the inbox. Showing what was loaded ${loadedAgo(state.inboxLoadedAt)} ago.`
                    : `Couldn't refresh ${list.noun}, so ${process.env.MATRON_FIXTURES !== "false" && view === "inbox" ? "it" : "they"} may be out of date.`}{" "}
                <button type="button" className="mj_TrackerTextButton" onClick={() => void list.reload()}>
                    Retry
                </button>
            </div>
        ) : null;
        if (view === "missions") {
            return process.env.MATRON_FIXTURES !== "false" && projectsMode ? (
                <>
                    {state.projectsError ? (
                        <div className="mj_TrackerStaleNotice" role="status">
                            Couldn't refresh projects, so they may be out of date.{" "}
                            <button
                                type="button"
                                className="mj_TrackerTextButton"
                                onClick={() => void client.loadProjects()}
                            >
                                Retry
                            </button>
                        </div>
                    ) : null}
                    {state.missionsError ? (
                        <div className="mj_TrackerStaleNotice" role="status">
                            Couldn't refresh unfiled missions, so they may be out of date.{" "}
                            <button
                                type="button"
                                className="mj_TrackerTextButton"
                                onClick={() => void client.loadMissions()}
                            >
                                Retry
                            </button>
                        </div>
                    ) : null}
                    <ProjectsDashboard
                        header={briefingCard(false)}
                        projects={state.projects ?? []}
                        unfiled={state.missions ?? []}
                        onOpenProject={(num) => client.openTrackerProject(num)}
                        onOpenMission={(num) => client.openTrackerMission(num)}
                        onCreateProject={async (title, body) => {
                            const out = await client.createTrackerProject(title, body);
                            return "error" in out ? out.error : null;
                        }}
                        onMoveMission={moveMission}
                    />
                </>
            ) : (
                <>
                    {briefingCard(true)}
                    {staleNotice}
                    <MissionsList
                        missions={state.missions ?? []}
                        onOpenMission={(num) => client.openTrackerMission(num)}
                    />
                </>
            );
        }
        if (view === "memories") {
            // A refresh that failed after a load keeps the list (loaders never clear data on
            // failure) but says it may be out of date and offers a retry, as the item detail does.
            return (
                <>
                    {staleNotice}
                    <MemoriesList
                        memories={state.memories ?? []}
                        onOpenMemory={(name) => client.openTrackerMemory(name)}
                        onNewMemory={() => client.openTrackerMemory("")}
                    />
                </>
            );
        }
        return (
            <>
                {staleNotice}
                {state.inboxTruncated ? (
                    <div className="mj_TrackerStaleNotice" role="status">
                        Showing a partial inbox — too many open items to load them all. Some rows may be missing.
                    </div>
                ) : null}
                <ItemsInbox
                    items={state.inboxItems?.filter(inboxVisible) ?? []}
                    done={state.inboxDone && { ...state.inboxDone, items: state.inboxDone.items.filter(inboxVisible) }}
                    client={client}
                    onOpenItem={(num) => client.openTrackerItem(num)}
                    onSearchEverything={(query) => client.openSearch(query)}
                />
            </>
        );
    })();

    // Pages in the new look that carry their own head and the Projects side column: the tracker's
    // title, close button and tabs give way to them under the new shell (shell.pcss).
    const pageHead =
        newMissionShown || newProjectShown || newProjectsShown || (memoriesLook === "new" && view === "memories");
    const screenLook =
        view === "inbox" && (selectedProjectId == null || forYouHostsDetail)
            ? forYouLook
            : view === "memories"
              ? memoriesLook
              : view === "search"
                ? searchLook
                : selectedMissionId != null
                  ? missionLook
                  : projectsLook;
    const pane = (
        <div
            className="mj_TrackerPane"
            data-palette={screenLook === "current" ? "current" : undefined}
            {...(pageHead ? { "data-head": "page" } : {})}
        >
            {screenOwnsTop || (newShell && newProjectsShown) ? null : (
                <div className="mj_TrackerPane_top">
                    <button
                        type="button"
                        className="mj_IconButton mj_TrackerPane_close"
                        aria-label="Close tracker"
                        onClick={() => client.closeTrackerView()}
                    >
                        <CloseIcon />
                    </button>
                    <h1 className="mj_TrackerPane_title">{view === "search" ? "Search" : "Tracker"}</h1>
                    {view === "search" ? null : (
                        <div className="mj_Seg mj_TrackerViewSwitch" role="tablist" aria-label="Tracker view">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={view === "missions"}
                                className={`mj_Seg_item mj_TrackerViewSwitch_tab${view === "missions" ? " mj_Seg_item_on mj_TrackerViewSwitch_tab_active" : ""}`}
                                onClick={() => switchView("missions")}
                            >
                                {state.projectsUnsupported ? "Missions" : "Projects"}
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={view === "inbox"}
                                className={`mj_Seg_item mj_TrackerViewSwitch_tab${view === "inbox" ? " mj_Seg_item_on mj_TrackerViewSwitch_tab_active" : ""}`}
                                onClick={() => switchView("inbox")}
                            >
                                For you
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={view === "memories"}
                                className={`mj_Seg_item mj_TrackerViewSwitch_tab${view === "memories" ? " mj_Seg_item_on mj_TrackerViewSwitch_tab_active" : ""}`}
                                onClick={() => switchView("memories")}
                            >
                                Memories
                            </button>
                        </div>
                    )}
                    {state.trackerLoading ? <span className="mj_TrackerPane_spinner" aria-label="Loading" /> : null}
                    <ShellHistoryArrows at="tracker" />
                </div>
            )}

            {state.trackerError &&
            !(view === "inbox" && state.trackerError === state.inboxError) &&
            !(phoneForYou && itemDetail && selectedItemLoadFailed) ? (
                <div className="mj_TrackerErrorBanner" role="alert">
                    {state.trackerError}
                </div>
            ) : null}

            {view === "docs" ? (
                <div className="mj_TrackerPane_body" data-look="new">
                    <Suspense
                        fallback={
                            <div className="mj_TrackerEmpty" role="status">
                                <p className="mj_TrackerEmpty_title">Loading…</p>
                            </div>
                        }
                    >
                        <DocsMount client={client} state={state} />
                    </Suspense>
                </div>
            ) : memoriesLook === "new" && view === "memories" ? (
                <div className="mj_TrackerPane_body" data-look="new">
                    <Suspense
                        fallback={
                            <div className="mj_TrackerEmpty" role="status">
                                <p className="mj_TrackerEmpty_title">Loading…</p>
                            </div>
                        }
                    >
                        <MemoriesMount client={client} state={state} visible={visible} />
                    </Suspense>
                </div>
            ) : forYouHostsDetail ? (
                <div className="mj_TrackerPane_body" data-look="new">
                    <ForYouMount
                        client={client}
                        state={state}
                        detail={
                            selectedItemId != null && (itemDetail || previewItem || selectedItemLoadFailed)
                                ? body
                                : null
                        }
                    />
                </div>
            ) : newSearch ? (
                <div className="mj_TrackerPane_body" data-look="new">
                    {body}
                </div>
            ) : (
                <div className="mj_TrackerPane_body" {...(pageHead ? { "data-look": "new" } : {})}>
                    {sideShown ? (
                        <ProjectsMount
                            client={client}
                            projects={state.projects ?? []}
                            missions={state.missions ?? []}
                            detail={body}
                            selectedProject={newProjectShown ? selectedProjectId : missionProjectNum}
                        />
                    ) : (
                        body
                    )}
                </div>
            )}
        </div>
    );
    // With the new tasks look on, items here take the new detail and rows (the new For you sets its own).
    return (
        <DetailVariantContext.Provider value={tasksLook ? "new" : "current"}>
            <TrackerHeadHost>{pane}</TrackerHeadHost>
        </DetailVariantContext.Provider>
    );
}
