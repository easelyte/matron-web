/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { Icon } from "./icons";

/** A person's initial, or the drawing every agent in a people chat has: both names may start the same. */
export function PortraitFace({ name, agent }: { name: string; agent?: boolean }) {
    return agent ? (
        <Icon>
            <rect x="4" y="7" width="16" height="12" rx="3" />
            <path d="M12 7V4m-4 8v2m8-2v2" />
        </Icon>
    ) : (
        Array.from(name.trim())[0]?.toLocaleUpperCase()
    );
}

export function Portrait({ name, agent, starter }: { name: string; agent?: boolean; starter?: boolean }) {
    return (
        <span
            className="mj_PeoplePortrait"
            data-agent={agent || undefined}
            data-starter={starter || undefined}
            aria-hidden="true"
        >
            <PortraitFace name={name} agent={agent} />
        </span>
    );
}
