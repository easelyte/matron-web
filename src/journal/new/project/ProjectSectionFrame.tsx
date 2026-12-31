/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useRef } from "react";

import { ChevronLeftIcon } from "../../icons";
import type { Mission, Project, ProjectSection } from "../../types";
import { TrackerHeadArrows } from "../shell/HistoryArrows";
const projectSectionTitles = {
    history: "This week and before",
    missions: "Missions",
    files: "Files",
} satisfies Record<ProjectSection, string>;

export function ProjectSectionFrame({
    section,
    onBack,
    title,
    backLabel = "Back to project",
    children,
    actions,
    caption,
}: React.PropsWithChildren<{
    section: ProjectSection;
    onBack: () => void;
    /** The heading; by default the section's name. A shared project names itself. */
    title?: string;
    backLabel?: string;
    actions?: React.ReactNode;
    caption?: string;
}>): React.ReactElement {
    const heading = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
        heading.current?.focus({ preventScroll: true });
    }, [section, title]);
    const pageTitle = (
        <h1 className="mn_PageTitle" ref={heading} tabIndex={-1} title={caption ? title : undefined}>
            {title ?? projectSectionTitles[section]}
        </h1>
    );
    return (
        <div className="mn_PageHost mn_ProjectHost mn_PjSummaryHost" data-shared-project={caption ? "" : undefined}>
            <div className="mn_Page">
                <header className="mn_PageHead">
                    <button className="mn_PjBack" type="button" onClick={onBack} aria-label={backLabel}>
                        <ChevronLeftIcon aria-hidden="true" />
                    </button>
                    <TrackerHeadArrows />
                    {caption && pageTitle}
                    {actions}
                </header>
                <div className="mn_PjBody" data-project-view={section}>
                    {caption ? <p className="mn_PjSharedCaption">{caption}</p> : pageTitle}
                    {children}
                </div>
            </div>
        </div>
    );
}

/** For the owner of a shared project: this mission is not among what the others see. */
export function KeptOut({
    project,
    mission,
}: {
    project: Pick<Project, "shared_with">;
    mission: Pick<Mission, "kept_out">;
}): React.ReactElement | null {
    return project.shared_with?.length && mission.kept_out ? (
        <>
            {" "}
            <span className="mn_StateTag">Kept out</span>
        </>
    ) : null;
}
