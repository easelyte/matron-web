/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The mission page's brief layout (look.mission=next): the parts MissionScreen draws in place of
 * the Status card. The head's health and due marks, then the lead (where the mission stands, the
 * status's first paragraph), the rest of the status, and the "Claude now" meta line. Styles in
 * brief.pcss; every value is fixed until the server pushes a change (no clocks tick here).
 */

import React from "react";

import { MarkdownBody } from "../../markdown";
import type { MissionDetail, TrackerLinkHandler } from "../../types";
import { claudeNow, dueLabel, HEALTH_LABELS, missionHealth, splitStatus } from "./model";
import "./brief.pcss";

/** The head's quiet marks after the title: the health dot and the due date, each only when set. */
export function BriefHeadMarks({ mission }: { mission: MissionDetail["mission"] }): React.ReactElement | null {
    const health = missionHealth(mission);
    const due = dueLabel(mission.due);
    if (!health && !due) return null;
    return (
        <span className="mn_BriefMarks">
            {health ? (
                <span className="mn_BriefHealth" data-health={health}>
                    <span className="mn_BriefHealth_dot" aria-hidden="true" />
                    {HEALTH_LABELS[health]}
                </span>
            ) : null}
            {due ? <span className="mn_BriefDue">{due}</span> : null}
        </span>
    );
}

/** Where the mission stands: the lead, the paragraph under it, and what Claude is doing now. */
export function BriefLead({
    detail,
    now,
    onTrackerLink,
}: {
    detail: MissionDetail;
    now: number;
    onTrackerLink?: TrackerLinkHandler;
}): React.ReactElement {
    const { mission } = detail;
    const status = splitStatus(mission.status);
    const line = claudeNow(detail, now);
    return (
        <section className="mn_BriefLead" aria-label="Where it stands">
            {status ? (
                <>
                    <div className="mn_BriefLead_big">
                        <MarkdownBody
                            text={status.lead}
                            label={`mission-lead-${mission.num}`}
                            onTrackerLink={onTrackerLink}
                        />
                    </div>
                    {status.rest ? (
                        <div className="mn_BriefLead_para">
                            <MarkdownBody
                                text={status.rest}
                                label={`mission-status-${mission.num}`}
                                onTrackerLink={onTrackerLink}
                            />
                        </div>
                    ) : null}
                </>
            ) : (
                <p className="mn_BriefLead_empty">No status yet.</p>
            )}
            {line ? (
                <p className="mn_BriefNow" data-activity={line.activity}>
                    <span className="mn_BriefNow_doing">
                        <span className="mn_BriefNow_dot" aria-hidden="true" />
                        Claude now: {line.doing}
                    </span>
                    {line.since ? <span>· {line.since}</span> : null}
                    {line.updated ? <span>· {line.updated}</span> : null}
                </p>
            ) : null}
        </section>
    );
}
