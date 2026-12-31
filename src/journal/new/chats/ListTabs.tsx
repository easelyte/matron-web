/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { Icon } from "../../icons";

// Apart from ChatListParts, so that the Docs page needs no more of the Chats list than this.

/** A list's tabs, as Chats draws them. A tab without a count shows its label alone. */
export function ListTabs<Tab extends string>({
    label,
    tabs,
    selected,
    onSelect,
}: {
    label: string;
    tabs: ReadonlyArray<{ id: Tab; label: string; count: number | null }>;
    selected: Tab;
    onSelect: (tab: Tab) => void;
}): React.ReactElement {
    return (
        <div className="mn_ChatTabs" role="group" aria-label={label}>
            {tabs.map(({ id, label, count }) => (
                <button
                    key={id}
                    type="button"
                    data-tab={id}
                    className="mn_ChatTabs_tab"
                    aria-pressed={selected === id}
                    aria-label={count !== null ? `${label}, ${count}` : label}
                    onClick={(event) => {
                        onSelect(id);
                        event.currentTarget.focus({ preventScroll: true });
                    }}
                >
                    {label}
                    {count !== null && <span className="mn_ChatTabs_count">{count}</span>}
                </button>
            ))}
        </div>
    );
}

/** The new-look New chat button's glyph and word. */
export function NewChatLabel(): React.ReactElement {
    return (
        <>
            <Icon>
                <path d="M12 5v14M5 12h14" />
            </Icon>
            <span className="mn_ChatList_newText">New</span>
        </>
    );
}
