/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { YOUR_AGENT } from "../../agent-name";
import { formatClockTime } from "../../date-format";
import { ChevronRightIcon, FileIcon } from "../../icons";
import type { DocSummary } from "./source";
import "./docs-entrances.pcss";

export function DocRow({
    doc,
    menu,
    card,
    onOpen,
    agent,
    note,
    more,
}: {
    doc: Pick<DocSummary, "title" | "updated_at">;
    agent?: string;
    /** Why there is no version to show. */
    note?: string;
    /** Said after who changed it and when. */
    more?: string;
    menu?: boolean;
    card?: boolean;
    onOpen?: (trigger: HTMLButtonElement) => void;
}) {
    const Row = onOpen ? "button" : "div";
    return (
        <Row
            type={onOpen ? "button" : undefined}
            className={`mn_DocRow${card ? " mn_DocCard" : ""}`}
            role={menu ? "menuitem" : undefined}
            tabIndex={menu ? -1 : undefined}
            onClick={onOpen ? (event) => onOpen(event.currentTarget as HTMLButtonElement) : undefined}
        >
            <span className="mn_DocIcon">
                <FileIcon aria-hidden />
            </span>
            <span className="mn_DocRow_text">
                <strong>{doc.title}</strong>
                <small>
                    {note ??
                        `${agent ?? YOUR_AGENT}\u00a0· ${formatClockTime(doc.updated_at)}${more ? `\u00a0· ${more}` : ""}`}
                </small>
            </span>
            {onOpen && <ChevronRightIcon aria-hidden />}
        </Row>
    );
}
