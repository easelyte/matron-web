/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { ProjectsIcon } from "../../icons";
import { rowPreviewText } from "../../plain-text";
import { KindGlyph, PillButton } from "../primitives/primitives";
import type { ForYouRow } from "./model";
import "./for-you-row.pcss";

export const ItemListRow = React.memo(function ItemListRow({
    as: Element = "li",
    row,
    selected = false,
    busy = false,
    label,
    describedBy,
    context,
    actionLabel,
    onOpen,
    onAction,
    onSecondary,
    ...events
}: {
    as?: "li" | "div";
    row: ForYouRow;
    selected?: boolean;
    busy?: boolean;
    label?: string;
    describedBy?: string;
    context?: string;
    actionLabel?: string;
    onOpen: React.MouseEventHandler<HTMLButtonElement>;
    onAction?: React.MouseEventHandler<HTMLButtonElement>;
    onSecondary?: React.MouseEventHandler<HTMLButtonElement>;
} & React.DOMAttributes<HTMLElement>): React.ReactElement {
    return (
        <Element
            className={`mn_FyRow${selected ? " mn_FyRow_selected" : ""}${row.muted ? " mn_FyRow_muted" : ""}${row.wholeTitle ? " mn_FyRow_whole" : ""}`}
            data-num={row.num}
            data-kind={row.kind}
            data-project-share={row.projectShare || undefined}
            {...events}
        >
            <button
                type="button"
                className="mn_FyRow_open"
                aria-label={label}
                aria-describedby={describedBy}
                aria-current={selected ? "true" : undefined}
                onClick={onOpen}
            >
                <KindGlyph kind={row.kind} />
                <span className="mn_FyRow_head">
                    <span className="mn_FyRow_title">{row.title}</span>
                    <span className="mn_FyRow_time">{row.time}</span>
                </span>
                <span className="mn_FyRow_summary">
                    {row.peopleCard ? `“${row.latestMessage}”` : rowPreviewText(row.latestMessage)}
                </span>
                <span className="mn_FyRow_metadata">
                    <span className="mn_FyRow_meta">
                        <span className="mn_FyRow_num">#{row.num}</span>
                        {row.status && <span className="mn_FyRow_status">{row.status}</span>}
                        {row.box && (
                            <span className="mn_FyRow_box">
                                <span className="mn_FyRow_dot" aria-hidden="true" />
                                {row.box}
                            </span>
                        )}
                        {row.comments !== undefined && (
                            <span className="mn_FyRow_comments" aria-label={`${row.comments} comments`}>
                                <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true" fill="none">
                                    <path
                                        d="M5 5h14v10H10l-4 4v-4H5z"
                                        stroke="currentColor"
                                        strokeWidth="2"
                                        strokeLinejoin="round"
                                    />
                                </svg>
                                {row.comments}
                            </span>
                        )}
                        {row.mission && (
                            <span className="mn_FyRow_mission">
                                <ProjectsIcon aria-hidden="true" />
                                <span className="mn_FyRow_missionName">{row.mission}</span>
                            </span>
                        )}
                    </span>
                    {context && (
                        <span className="mn_FyRow_context" title={context}>
                            {context}
                        </span>
                    )}
                </span>
            </button>
            {(row.peopleCard || row.secondary) && row.button ? (
                <div className="mn_FyPeopleCardActions">
                    <PillButton
                        variant={row.button.variant}
                        disabled={busy}
                        aria-label={row.projectShare ? `${row.button.label}: ${row.title}` : undefined}
                        onClick={onAction}
                    >
                        {row.button.label}
                    </PillButton>
                    {row.secondary && (
                        <PillButton
                            variant="outline"
                            disabled={busy}
                            aria-label={row.projectShare ? `${row.secondary}: ${row.title}` : undefined}
                            onClick={onSecondary}
                        >
                            {row.secondary}
                        </PillButton>
                    )}
                </div>
            ) : (
                row.button && (
                    <PillButton
                        className={
                            row.button.variant === "filled" ? "mn_FyRow_button" : "mn_FyRow_button mn_PillButton_answer"
                        }
                        variant={row.button.variant}
                        disabled={busy}
                        title={row.button.label}
                        aria-label={actionLabel ?? row.button.label}
                        onClick={onAction}
                    >
                        <span>{row.button.label}</span>
                    </PillButton>
                )
            )}
        </Element>
    );
});
