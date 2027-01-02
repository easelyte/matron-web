/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { ChevronDownIcon, ChevronUpIcon } from "../../../icons";
import { type DocsRow, type DocsSort, type Place, sortRows } from "./model";
import type { useRowPress } from "./RowMenu";

const COLUMNS: [DocsSort, string][] = [
    ["name", "Name"],
    ["changed", "Last change"],
    ["chat", "Chat"],
    ["mission", "Mission"],
    ["project", "Project"],
    ["who", "Shared"],
];

export type Sorted = { by: DocsSort; down: boolean };

/** Every document with the whole page to itself. Looks as the Boxes table does. */
export function DocsTable({
    rows,
    sorted: { by, down },
    sort,
    press,
    onOpen,
}: {
    rows: readonly DocsRow[];
    sorted: Sorted;
    sort: (next: Sorted) => void;
    press: ReturnType<typeof useRowPress>;
    onOpen: (row: DocsRow, keys: boolean) => void;
}): React.ReactElement {
    const link = (place: Place | undefined): React.ReactNode =>
        place && (
            <button
                type="button"
                className="mn_DocsTable_link"
                title={place.name}
                onClick={(event) => {
                    event.stopPropagation();
                    place.open();
                }}
            >
                {place.name}
            </button>
        );
    return (
        <table className="mn_DocsTable">
            <thead>
                <tr>
                    {COLUMNS.map(([id, label]) => (
                        <th
                            key={id}
                            scope="col"
                            data-column={id}
                            aria-sort={by === id ? (down ? "descending" : "ascending") : undefined}
                        >
                            <button
                                type="button"
                                onClick={() => sort({ by: id, down: by === id ? !down : id === "changed" })}
                            >
                                {label}
                                {by === id && (down ? <ChevronDownIcon aria-hidden /> : <ChevronUpIcon aria-hidden />)}
                            </button>
                        </th>
                    ))}
                </tr>
            </thead>
            <tbody>
                {sortRows(rows, by, down).map((row) => (
                    <tr key={row.key} {...press(row)} onClick={(event) => onOpen(row, event.detail === 0)}>
                        <th scope="row" data-column="name">
                            {/* The row opens it too; this is the way there for the keyboard. */}
                            <button type="button" className="mn_DocsTable_name" data-opens={row.key} title={row.title}>
                                {row.title}
                            </button>
                        </th>
                        <td data-column="changed">{row.changed}</td>
                        <td data-column="chat">{link(row.from.chat)}</td>
                        <td data-column="mission">{link(row.from.mission)}</td>
                        <td data-column="project">{link(row.from.project)}</td>
                        <td data-column="who">{row.who}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}
