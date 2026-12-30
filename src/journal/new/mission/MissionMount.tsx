/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Connects the mission page to the live client.
 */

import React, { lazy, Suspense, useCallback, useMemo, useState, useSyncExternalStore } from "react";

import type { MatronJournalClient } from "../../client";
import type { Feedback } from "../../feedback";
import { copyText } from "../../clipboard";
import { useLook } from "../../look";
import { moveTargets } from "../../tracker/ProjectFiling";
import type { MissionDetail, Milestone, Project } from "../../types";
import { FeedbackToast } from "../primitives/primitives";
import { useWaitingCard } from "../page/waiting";
import { boardColumns, missionLink } from "./model";
import { ShareSurface } from "../sharing/entry";
import { MissionScreen } from "./MissionScreen";

const MissionDocuments = lazy(() => import("../docs/MissionDocuments"));

export function MissionMount({
    client,
    detail,
    project,
    projects,
    onBack,
    onOpenProject,
    now = Date.now(),
}: {
    client: MatronJournalClient;
    detail: MissionDetail;
    project?: Pick<Project, "num" | "title"> | null;
    /** Every known project: the move choices are its open ones. Undefined without projects. */
    projects?: Project[];
    onBack: () => void;
    onOpenProject?: (num: number) => void;
    now?: number;
}): React.ReactElement {
    const { mission } = detail;
    const { projectShareEnabled, conversations } = client.getSnapshot();
    const onJump = useCallback(
        (milestone: Milestone) => void client.focusMessage(milestone.convo_id, milestone.seq),
        [client],
    );
    const onOpenConversation = useCallback((id: string) => void client.selectConversation(id), [client]);
    const [notice, setNotice] = useState<Feedback | null>(null);
    const projectsLook = useLook("projects");
    const docsAccount = useSyncExternalStore(client.subscribe, () => {
        const state = client.getSnapshot();
        return state.docsEnabled ? state.session : undefined;
    });

    const waiting = useMemo(() => boardColumns(detail.items).needsYou, [detail.items]);
    const reload = useCallback(() => {
        if (client.getSnapshot().trackerView?.selectedMissionId === mission.num) void client.loadMission(mission.num);
    }, [client, mission.num]);
    const { asks, answering, onAnswer } = useWaitingCard(client, waiting, reload);
    const onCopyLink = useCallback(async () => {
        const session = client.getSnapshot().session;
        const ok = !!session && (await copyText(missionLink(session.serverUrl, session.username, mission.num)));
        setNotice({ failed: !ok, message: ok ? "Link copied" : session ? "Couldn't copy link." : "Not signed in." });
    }, [client, mission.num]);

    return (
        <>
            <MissionScreen
                key={mission.id}
                sharedWith={<ShareSurface key={mission.id} client={client} kind="mission" id={mission.id} />}
                detail={
                    conversations.find((chat) => chat.id === mission.origin_convo_id)?.origin_private
                        ? { ...detail, mission: { ...mission, origin_private: true } }
                        : detail
                }
                project={project}
                now={now}
                onBack={onBack}
                onOpenProject={onOpenProject}
                onOpenItem={(num) => client.openTrackerItem(num)}
                onOpenConversation={onOpenConversation}
                onJump={onJump}
                onTrackerLink={(kind, target) => client.openTrackerLink(kind, target)}
                moveTargets={projects ? moveTargets(projects) : []}
                onEditFacts={(fields) => client.setMissionFacts(mission.id, fields)}
                projectShare={projectShareEnabled}
                onKeepOut={
                    projectShareEnabled
                        ? async () => {
                              const error = await client.keepMissionOut(mission.id, !mission.kept_out);
                              setNotice({
                                  failed: !!error,
                                  message:
                                      error ??
                                      (mission.kept_out
                                          ? "Included in project sharing"
                                          : "Kept out of project sharing"),
                              });
                          }
                        : undefined
                }
                onRefreshProjects={() => void client.loadProjects()}
                onMove={
                    projects ? (projectId, share) => client.moveTrackerMission(mission.id, projectId, share) : undefined
                }
                onClose={(summary) => client.closeTrackerMission(mission.id, summary)}
                onCopyLink={onCopyLink}
                loadClosedItems={(cursor) => client.fetchMissionClosedItems(mission, cursor)}
                asks={asks}
                answering={answering}
                onAnswer={onAnswer}
                documents={
                    docsAccount && (
                        <Suspense fallback={null}>
                            <MissionDocuments account={docsAccount} client={client} mission={mission} />
                        </Suspense>
                    )
                }
                filesClient={client}
                onOpenFiles={
                    project && projectsLook === "new"
                        ? () => client.openTrackerProject(project.num, "files")
                        : undefined
                }
            />
            {notice && <FeedbackToast feedback={notice} onExpire={() => setNotice(null)} />}
        </>
    );
}
