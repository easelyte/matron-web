/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { leavePages } from "../editor/save-state";
import type { DocOrigin } from "./model";

/** Three names this long fit beside each other on the narrowest phone, so only longer ones are cut. */
const WHOLE_NAME = 12;

/** What a document belongs to, in one line: its chat, its mission and its project, each a way there. */
export function OriginLine({ from }: { from: DocOrigin }): React.ReactElement | null {
    const places = (["chat", "mission", "project"] as const).flatMap((kind) => {
        const place = from[kind];
        return place ? [{ kind, ...place }] : [];
    });
    if (!places.length) return null;
    return (
        <div className="mn_DocOrigin">
            {places.map(({ kind, name, open }, index) => (
                <React.Fragment key={kind}>
                    {index > 0 && (
                        <span className="mn_DocRow_dot" aria-hidden="true">
                            {" · "}
                        </span>
                    )}
                    <button
                        type="button"
                        className="mn_DocsAction mn_DocOrigin_link"
                        data-long={name.length > WHOLE_NAME || undefined}
                        aria-label={`Open ${kind} ${name}`}
                        title={`${kind[0].toUpperCase()}${kind.slice(1)}: ${name}`}
                        onClick={() => leavePages(open)}
                    >
                        {name}
                    </button>
                </React.Fragment>
            ))}
        </div>
    );
}
