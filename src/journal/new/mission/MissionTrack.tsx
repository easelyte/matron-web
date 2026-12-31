/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useLayoutEffect, useRef, useState } from "react";
import { CheckIcon } from "../../icons";
import type { Milestone, MissionDetail } from "../../types";
import { trackSteps } from "./model";

function TrackStep({
    kind,
    title,
    note,
    prefix,
    description,
    onClick,
}: {
    kind: "done" | "now" | "waiting" | "next" | "end";
    title: string;
    note?: string | null;
    prefix?: string;
    description?: string;
    onClick?: () => void;
}): React.ReactElement {
    const Label = onClick ? "button" : "span";
    return (
        <li data-step={kind} aria-current={kind === "now" ? "step" : undefined}>
            <Label
                className="mn_TrackStep"
                type={onClick ? "button" : undefined}
                title={description ?? title}
                onClick={onClick}
            >
                <span className="mn_TrackNode" aria-hidden="true">
                    {kind === "done" ? <CheckIcon /> : kind === "end" ? "⚑" : null}
                </span>
                <span className="mn_TrackTitle">
                    {prefix && <span className="mj_SrOnly">{prefix}: </span>}
                    {title}
                </span>
                {note && (
                    <span className="mn_TrackNote" aria-hidden={kind === "now" || kind === "waiting" || undefined}>
                        {note}
                    </span>
                )}
                {description && <span className="mj_SrOnly">{description}</span>}
            </Label>
        </li>
    );
}

export function MissionTrack({
    detail,
    now,
    onJump,
    onOpenItem,
    onEarlier,
}: {
    detail: MissionDetail;
    now: number;
    onJump?: (milestone: Milestone) => void;
    onOpenItem: (num: number) => void;
    onEarlier: () => void;
}): React.ReactElement | null {
    const track = trackSteps(detail, now);
    const list = useRef<HTMLOListElement>(null);
    const [width, setWidth] = useState(1100);
    const hasTrack = track !== null;
    useLayoutEffect(() => {
        const node = list.current;
        if (!node) return;
        const measure = () => {
            if (node.clientWidth) setWidth(node.clientWidth);
        };
        measure();
        const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : undefined;
        observer?.observe(node);
        return () => observer?.disconnect();
    }, [hasTrack]);

    if (!track) return null;
    const { done, doneCount, current, waiting, future, end } = track;
    const narrow = width < 600;
    const earlier = doneCount - done.length;
    const doneSlots = narrow ? Number(doneCount > 0) : done.length + Number(earlier > 0);
    // Allow room for readable labels. Reserve slots for Now, Your call, the flag and completed steps.
    const slots = Math.max(1, Math.floor(width / 96) - 2 - Number(!!waiting) - doneSlots);
    const shown = future.length <= slots ? future.length : slots - 1;
    const folded = future.slice(shown);
    return (
        <ol ref={list} className="mn_Track" role="list" aria-label="Mission steps">
            {narrow && doneCount > 0 && <TrackStep kind="done" title={`${doneCount} done`} onClick={onEarlier} />}
            {!narrow && earlier > 0 && (
                <TrackStep kind="done" title={`${earlier} earlier`} prefix="Done" onClick={onEarlier} />
            )}
            {!narrow &&
                done.map(({ milestone, day }) => (
                    <TrackStep
                        key={milestone.id}
                        kind="done"
                        title={milestone.title}
                        note={day}
                        prefix="Done"
                        onClick={onJump && (() => onJump(milestone))}
                    />
                ))}
            <TrackStep kind="now" title={current} note="Now" prefix="Now" />
            {waiting && (
                <TrackStep
                    kind="waiting"
                    title={waiting.title}
                    note="Your call"
                    prefix="Waiting on you"
                    onClick={() => onOpenItem(waiting.num)}
                />
            )}
            {future.slice(0, shown).map(({ title, day }, index) => (
                <TrackStep key={index} kind="next" title={title} note={day} prefix="Next" />
            ))}
            {folded.length > 0 && (
                <TrackStep
                    kind="next"
                    title={`${folded.length} more`}
                    prefix="Next"
                    description={folded.map(({ title, day }) => (day ? `${title}, ${day}` : title)).join("; ")}
                />
            )}
            <TrackStep kind="end" title={end.title} note={end.due} prefix={end.title === "Done" ? undefined : "Done"} />
        </ol>
    );
}
