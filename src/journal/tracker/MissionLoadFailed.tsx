/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import type { MatronJournalClient } from "../client";
import { ChevronLeftIcon } from "../icons";
import { TrackerHeadArrows } from "../new/shell/HistoryArrows";

/** The selected mission's load failed with nothing loaded to show: says so and reloads it. */
export function MissionLoadFailed({
    client,
    onBack,
}: {
    client: MatronJournalClient;
    onBack: () => void;
}): React.ReactElement {
    return (
        <div className="mj_TrackerDetail">
            <div className="mj_TrackerDetail_head">
                <button type="button" className="mj_TrackerBack" aria-label="Back" onClick={onBack}>
                    <ChevronLeftIcon />
                </button>
                <TrackerHeadArrows />
            </div>
            <div className="mj_TrackerEmpty">
                <p className="mj_TrackerEmpty_title">Mission not on this device yet</p>
                <button
                    type="button"
                    className="mj_TrackerTextButton"
                    onClick={() => {
                        const id = client.getSnapshot().trackerView?.selectedMissionId;
                        if (id) void client.loadMission(id);
                    }}
                >
                    Try again
                </button>
            </div>
        </div>
    );
}
