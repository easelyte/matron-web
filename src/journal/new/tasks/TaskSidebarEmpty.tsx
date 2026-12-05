/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { ChecklistIcon } from "../../icons";

const COPY = {
    empty: ["Nothing tracked yet", "Questions, tasks and decisions the agent files appear here."],
    loading: ["Loading items…", "Tasks and decisions will appear here when they are ready."],
    failure: ["Couldn't load items", "Try again to view your tasks and decisions."],
    "item-loading": ["Loading item…", "The item will appear here when it is ready."],
    "item-failure": ["Couldn't load this item", "Try again to view the item."],
};

export interface TaskSidebarEmptyProps {
    state: keyof typeof COPY;
    onRetry?: () => void;
}

/** The new Tasks sidebar's empty treatment, shared by the list and item detail. */
export function TaskSidebarEmpty({ state, onRetry }: TaskSidebarEmptyProps): React.ReactElement {
    const [title, hint] = COPY[state];
    return (
        <div className="mn_TaskEmpty" role="status">
            <ChecklistIcon aria-hidden />
            <b>{title}</b>
            <span>{hint}</span>
            {onRetry ? (
                <button type="button" className="mj_TrackerTextButton" onClick={onRetry}>
                    Retry
                </button>
            ) : null}
        </div>
    );
}
