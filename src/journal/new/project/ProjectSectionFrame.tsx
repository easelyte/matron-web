/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useRef } from "react";

import { ChevronLeftIcon } from "../../icons";
import type { ProjectSection } from "../../types";
import { TrackerHeadArrows } from "../shell/HistoryArrows";
import { projectSectionTitles } from "./ProjectSummary";

export function ProjectSectionFrame({
    section,
    onBack,
    children,
}: React.PropsWithChildren<{ section: ProjectSection; onBack: () => void }>): React.ReactElement {
    const heading = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
        heading.current?.focus({ preventScroll: true });
    }, [section]);
    return (
        <div className="mn_PageHost mn_ProjectHost mn_PjSummaryHost">
            <div className="mn_Page">
                <header className="mn_PageHead">
                    <button className="mn_PjBack" type="button" onClick={onBack} aria-label="Back to project">
                        <ChevronLeftIcon aria-hidden="true" />
                    </button>
                    <TrackerHeadArrows />
                </header>
                <div className="mn_PjBody" data-project-view={section}>
                    <h1 className="mn_PageTitle" ref={heading} tabIndex={-1}>
                        {projectSectionTitles[section]}
                    </h1>
                    {children}
                </div>
            </div>
        </div>
    );
}
