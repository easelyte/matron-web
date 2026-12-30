/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { ChevronLeftIcon } from "../icons";
import { TrackerHeadArrows } from "../new/shell/HistoryArrows";

export function MissionLoadError({ onBack, onRetry }: { onBack: () => void; onRetry: () => void }): React.ReactElement {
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
                <button type="button" className="mj_TrackerTextButton" onClick={onRetry}>
                    Try again
                </button>
            </div>
        </div>
    );
}
