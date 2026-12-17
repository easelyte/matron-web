/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useRef, useState } from "react";

import { ChevronDownIcon, ChevronRightIcon } from "../../icons";
import type { ProjectSection, TimelineMedia, TimelineProjectRef, TimelineProjectSummary } from "../../types";
import { useLazyMediaUrl } from "../page/lazy-media";

export const projectSectionTitles = {
    history: "This week and before",
    missions: "Missions",
    files: "Files",
} satisfies Record<ProjectSection, string>;

export function ProjectPicture({
    media,
    mediaUrl,
}: {
    media: TimelineMedia;
    mediaUrl?: (id: string) => Promise<string>;
}): React.ReactElement {
    const ref = useRef<HTMLDivElement>(null);
    const url = useLazyMediaUrl(ref, media.blob_id, mediaUrl);
    const video = media.content_type?.startsWith("video/");
    return (
        <div className="mn_PjPicture" ref={ref}>
            {url &&
                (video ? (
                    <video
                        src={url}
                        controls
                        playsInline
                        preload="metadata"
                        aria-label={media.name || "Project video"}
                    />
                ) : (
                    <img src={url} alt={media.name || ""} decoding="async" />
                ))}
        </div>
    );
}

export function ProjectSummary({
    summary,
    waits,
    actions,
    thumbUrl,
    onOpenItem,
    onOpenSection,
    returnFocus,
}: {
    summary: TimelineProjectSummary;
    waits: TimelineProjectRef[];
    actions: React.ReactNode;
    thumbUrl?: (id: string) => Promise<string>;
    onOpenItem: (num: number) => void;
    onOpenSection?: (section: ProjectSection) => void;
    returnFocus?: ProjectSection;
}): React.ReactElement {
    const [expanded, setExpanded] = useState(false);
    const firstRevealed = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        if (expanded) firstRevealed.current?.focus();
    }, [expanded]);
    const sectionList = useRef<HTMLDivElement>(null);
    const title = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
        if (!returnFocus) return;
        const row = sectionList.current?.querySelector<HTMLButtonElement>(`[data-section="${returnFocus}"]:enabled`);
        (row ?? title.current)?.focus();
    }, [returnFocus]);

    const { project, media, counts, needs_you: waiting } = summary;
    const seen = new Set(waiting.map(({ id }) => id));
    const extra = waits.filter(({ id }) => {
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
    });
    const overflow = summary.needs_you_total - waiting.length;
    const showAll = expanded && overflow > 0 && extra.length > 0;
    const shown = showAll ? [...waiting, ...extra] : waiting;
    const more = !showAll && overflow > 0 ? `and ${overflow} more` : null;
    const sections = [
        ["history", `${counts.weeks} ${counts.weeks === 1 ? "week" : "weeks"}`, counts.weeks],
        [
            "missions",
            `${counts.missions_open} open, ${counts.missions_done} done`,
            counts.missions_open + counts.missions_done,
        ],
        ["files", String(counts.files), counts.files],
    ] as const;

    return (
        <>
            {media && <ProjectPicture media={media} mediaUrl={thumbUrl} />}
            <div className="mn_PjTitle">
                <h1 className="mn_PageTitle" ref={title} tabIndex={-1}>
                    {project.title}
                </h1>
                {actions}
            </div>
            {summary.sentence?.trim() && <p className="mn_PjSentence">{summary.sentence.trim()}</p>}
            {summary.next?.trim() && (
                <section className="mn_PjNext">
                    <h2 className="mn_PjLabel">Next</h2>
                    <p>{summary.next.trim()}</p>
                </section>
            )}
            {waiting.length > 0 && (
                <section className="mn_PjNeeds mn_PjRows">
                    <h2 className="mn_PjLabel">Needs you</h2>
                    {shown.map(({ id, num, title }, index) => (
                        <button
                            type="button"
                            className="mn_PjRow"
                            key={id}
                            ref={index === waiting.length ? firstRevealed : undefined}
                            aria-label={`Waiting for you: ${title}`}
                            onClick={() => onOpenItem(num)}
                        >
                            <span className="mn_PjDot" aria-hidden="true" />
                            <span className="mn_PjRowTitle">{title}</span>
                            <ChevronRightIcon aria-hidden="true" />
                        </button>
                    ))}
                    {more &&
                        (extra.length ? (
                            <button
                                type="button"
                                className="mn_PjRow mn_PjOverflow"
                                aria-description="Shows every item waiting for you"
                                onClick={() => setExpanded(true)}
                            >
                                <span className="mn_PjRowTitle">{more}</span>
                                <ChevronDownIcon aria-hidden="true" />
                            </button>
                        ) : (
                            <p className="mn_PjRow mn_PjOverflow">{more}</p>
                        ))}
                </section>
            )}
            <div className="mn_PjRows mn_PjLinks" ref={sectionList}>
                {sections.map(([key, count, total]) => (
                    <button
                        type="button"
                        className="mn_PjRow"
                        key={key}
                        data-section={key}
                        onClick={() => onOpenSection?.(key)}
                        disabled={total <= 0}
                    >
                        <span className="mn_PjRowTitle">{projectSectionTitles[key]}</span>
                        <span className="mn_PjCount">{count}</span>
                        <ChevronRightIcon aria-hidden="true" />
                    </button>
                ))}
            </div>
        </>
    );
}
