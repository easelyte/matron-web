/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import type { ProjectSharePreview, SharedAccess } from "../../types";

/** The one line saying what the chosen access lets the other person do. */
export function LevelLine({
    name,
    level,
    status = "a mission's",
}: {
    name: string;
    level: SharedAccess;
    status?: string;
}) {
    return (
        <p>
            {level === "read"
                ? `${name} can read, but not change anything.`
                : `${name} and ${name}'s assistant can also add steps, tasks and comments, close tasks, and set ${status} status.`}
        </p>
    );
}

export function ProjectShareWarning({
    name,
    preview,
    level,
}: {
    name: string;
    preview: ProjectSharePreview;
    level: SharedAccess;
}) {
    return (
        <div className="mn_ShareWarning">
            {!!preview.missions && (
                <p>
                    {name} will see the shareable missions in this project: {preview.missions} now
                    {preview.finished ? `, ${preview.finished} of them finished` : ""}. That includes their shareable
                    tasks, comments and files.
                </p>
            )}
            <p>
                <strong>
                    Anything you or your agent adds to this project later is shared too, without asking you again.
                </strong>
            </p>
            <p>
                Not shared: your chats, your documents
                {preview.kept_out
                    ? `, and ${preview.kept_out} ${preview.kept_out === 1 ? "mission that is" : "missions that are"} kept out`
                    : ""}
                .
            </p>
            <LevelLine name={name} level={level} />
        </div>
    );
}
