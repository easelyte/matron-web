/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { rowPreviewText } from "../../plain-text";
import { contributorWords, itemProvenance, itemStatusText, kindLabel, needsApprovalKey } from "../../tracker/format";
import { inlineRefsToText } from "../../tracker/inline-attachments";
import type { TrackerItem } from "../../types";
import { ItemListRow } from "../for-you/ForYouRow";
import { fromTrackerItem, toRow } from "../for-you/model";

export interface TaskSidebarRowProps {
    item: TrackerItem;
    now: number;
    currentConvoId: string;
    originTitle: string;
    isAll: boolean;
    box?: string;
    mission?: string;
    describedBy?: string;
    busy: boolean;
    onOpen: (num: number, button: HTMLButtonElement) => void;
    onAnswer: (item: TrackerItem, label: string, button: HTMLButtonElement) => void;
}

export const TaskSidebarRow = React.memo(function TaskSidebarRow({
    item,
    now,
    currentConvoId,
    originTitle,
    isAll,
    box,
    mission,
    describedBy,
    busy,
    onOpen,
    onAnswer,
}: TaskSidebarRowProps): React.ReactElement {
    // The panel has list records. Ordinary question answers need the thread for follow-up options.
    const mapped = fromTrackerItem(item, { box: () => box, mission: () => mission }, null);
    const row = toRow(mapped, now);
    row.latestMessage = inlineRefsToText(row.latestMessage);
    if (item.retired) row.button = null;

    const provenance = itemProvenance(item, currentConvoId);
    const origin =
        provenance.kind === "elsewhere"
            ? `Handle elsewhere · from ${originTitle}`
            : provenance.kind === "other" && isAll
              ? `from ${originTitle}`
              : undefined;
    const contributor = contributorWords(item.contributor);
    const by = contributor ? `by ${contributor}` : undefined;
    const label = [
        row.kind === "approval" ? "Approval" : kindLabel(item.kind),
        `number ${row.num}`,
        row.title,
        origin,
        by,
        itemStatusText(item),
        row.time,
        rowPreviewText(row.latestMessage),
        row.box,
        row.comments && `${row.comments} comments`,
        row.mission,
    ]
        .filter(Boolean)
        .join(", ");
    const action = row.button?.label;

    return (
        <ItemListRow
            as="div"
            row={row}
            label={label}
            describedBy={describedBy}
            context={[origin, by].filter(Boolean).join(" · ")}
            busy={busy}
            actionLabel={action && `${action}, number ${row.num}`}
            onOpen={(event) => onOpen(row.num, event.currentTarget)}
            onAction={(event) => {
                if (!action) return;
                if (needsApprovalKey(item, action)) onOpen(row.num, event.currentTarget);
                else onAnswer(item, action, event.currentTarget);
            }}
        />
    );
});
