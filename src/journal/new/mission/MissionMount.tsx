/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Mounts the new mission page on the live client: the loaded mission detail in, taps out to the
 * same client calls the current mission page makes. Shown in place of the current page when
 * `look.mission` is `new`, or `next` for the staged brief layout (see TrackerPane).
 */

import React, { useCallback, useState } from "react";

import type { MatronJournalClient } from "../../client";
import type { Feedback } from "../../feedback";
import { copyText } from "../../clipboard";
import { moveTargets } from "../../tracker/ProjectFiling";
import type { MissionDetail, Milestone, Project } from "../../types";
import { FeedbackToast } from "../primitives/primitives";
import { missionLink } from "./model";
import { ShareSurface } from "../sharing/entry";
import { MissionScreen } from "./MissionScreen";
import type { MissionLayout } from "./model";

export function MissionMount({
    client,
    detail,
    project,
    projects,
    onBack,
    onOpenProject,
    layout = "cards",
    now = Date.now(),
}: {
    client: MatronJournalClient;
    detail: MissionDetail;
    project?: Pick<Project, "num" | "title"> | null;
    /** Every known project: the move choices are its open ones. Undefined without projects. */
    projects?: Project[];
    onBack: () => void;
    onOpenProject?: (num: number) => void;
    layout?: MissionLayout;
    now?: number;
}): React.ReactElement {
    const { mission } = detail;
    const onJump = useCallback(
        (milestone: Milestone) => void client.focusMessage(milestone.convo_id, milestone.seq),
        [client],
    );
    const onOpenConversation = useCallback((id: string) => void client.selectConversation(id), [client]);
    const [notice, setNotice] = useState<Feedback | null>(null);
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
                detail={detail}
                layout={layout}
                project={project}
                now={now}
                onBack={onBack}
                onOpenProject={onOpenProject}
                onOpenItem={(num) => client.openTrackerItem(num)}
                onOpenConversation={onOpenConversation}
                onJump={onJump}
                onTrackerLink={(kind, target) => client.openTrackerLink(kind, target)}
                moveTargets={projects ? moveTargets(projects) : []}
                onMove={projects ? (projectId) => client.moveTrackerMission(mission.id, projectId) : undefined}
                onClose={(summary) => client.closeTrackerMission(mission.id, summary)}
                onCopyLink={onCopyLink}
                loadClosedItems={(cursor) => client.fetchMissionClosedItems(mission, cursor)}
            />
            {notice && <FeedbackToast feedback={notice} onExpire={() => setNotice(null)} />}
        </>
    );
}
