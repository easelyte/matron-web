/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new app frame's phone tab bar (design shell spec SH-5), shown under 600 wide in place of
 * the rail: a floating glass capsule with Coordinator, For you, Chats and More, and a detached
 * Search circle at its end. More opens a sheet with the other destinations, carrying the same
 * counts as their rail tiles (SH-4). The parent owns the routing; this component only reports
 * taps. CSS shows it only under 600 wide; shell-layout.ts says on which pages.
 */

import React, { useEffect, useRef, useState } from "react";

import type { NavKey } from "../../NavRail";
import {
    ConversationsIcon,
    DecisionsIcon,
    KebabIcon,
    MemoriesIcon,
    PersonCheckIcon,
    ProjectsIcon,
    PulseIcon,
    SearchIcon,
    SettingsIcon,
} from "../../icons";
import type { ShellTab } from "./shell-layout";

import "./shell.pcss";

type IconComponent = (props: React.SVGProps<SVGSVGElement>) => React.ReactElement;

export interface ShellTabBarProps {
    tab: ShellTab;
    counts: Partial<Record<NavKey, number>>;
    coordinatorUnread: number;
    /** Whether the Coordinator tab is offered (the rail's rule: only with a Coordinator chat or chooser). */
    coordinator: boolean;
    onCoordinator: () => void;
    onSelect: (key: NavKey) => void;
    onSettings: () => void;
}

function Badge({ count, tone }: { count: number; tone: "needs-you" | "unread" }): React.ReactElement | null {
    if (count <= 0) return null;
    return (
        <span className={`mn_ShellBadge mn_ShellBadge_${tone}`} aria-hidden="true">
            {count > 99 ? "99+" : count}
        </span>
    );
}

function named(label: string, count: number, noun: string): string {
    return count > 0 ? `${label}, ${count} ${noun}` : label;
}

const MORE_ROWS: ReadonlyArray<{ key: NavKey; label: string; Icon: IconComponent; noun: string }> = [
    { key: "projects", label: "Projects", Icon: ProjectsIcon, noun: "need you" },
    { key: "memories", label: "Memories", Icon: MemoriesIcon, noun: "need you" },
    { key: "ops", label: "Ops", Icon: PulseIcon, noun: "" },
];

export function ShellTabBar({
    tab,
    counts,
    coordinatorUnread,
    coordinator,
    onCoordinator,
    onSelect,
    onSettings,
}: ShellTabBarProps): React.ReactElement {
    const [moreOpen, setMoreOpen] = useState(false);
    const moreButton = useRef<HTMLButtonElement>(null);
    const sheet = useRef<HTMLDivElement>(null);
    const moreCount = MORE_ROWS.reduce((sum, row) => sum + (counts[row.key] ?? 0), 0);

    useEffect(() => {
        if (!moreOpen) return;
        sheet.current?.querySelector<HTMLElement>("button")?.focus();
        const onKey = (event: KeyboardEvent): void => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            setMoreOpen(false);
            moreButton.current?.focus();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [moreOpen]);

    const choose = (run: () => void): void => {
        setMoreOpen(false);
        run();
    };

    const tabButton = (
        key: ShellTab,
        label: string,
        Icon: IconComponent,
        count: number,
        noun: string,
        tone: "needs-you" | "unread",
        onClick: () => void,
    ): React.ReactElement => (
        <button
            type="button"
            className="mn_ShellTab"
            data-tab={key}
            aria-current={tab === key ? "page" : undefined}
            aria-label={named(label, count, noun)}
            onClick={onClick}
        >
            <span className="mn_ShellTab_icon" aria-hidden="true">
                <Icon />
                <Badge count={count} tone={tone} />
            </span>
            <span className="mn_ShellTab_label" aria-hidden="true">
                {label}
            </span>
        </button>
    );

    return (
        <div className="mn_ShellTabBarHost" data-testid="shell-tab-bar">
            <nav className="mn_ShellTabBar" aria-label="Sections">
                {coordinator &&
                    tabButton(
                        "coordinator",
                        "Coordinator",
                        PersonCheckIcon,
                        coordinatorUnread,
                        "unread",
                        "unread",
                        () => choose(onCoordinator),
                    )}
                {tabButton("for-you", "For you", DecisionsIcon, counts.decisions ?? 0, "need you", "needs-you", () =>
                    choose(() => onSelect("decisions")),
                )}
                {tabButton("chats", "Chats", ConversationsIcon, counts.conversations ?? 0, "unread", "unread", () =>
                    choose(() => onSelect("conversations")),
                )}
                <button
                    ref={moreButton}
                    type="button"
                    className="mn_ShellTab"
                    data-tab="more"
                    aria-current={tab === "more" ? "page" : undefined}
                    aria-label={named("More", moreCount, "need you")}
                    aria-haspopup="dialog"
                    aria-expanded={moreOpen}
                    onClick={() => setMoreOpen((open) => !open)}
                >
                    <span className="mn_ShellTab_icon" aria-hidden="true">
                        <KebabIcon />
                        <Badge count={moreCount} tone="needs-you" />
                    </span>
                    <span className="mn_ShellTab_label" aria-hidden="true">
                        More
                    </span>
                </button>
            </nav>
            <button
                type="button"
                className="mn_ShellSearch"
                aria-label="Search"
                onClick={() => choose(() => onSelect("search"))}
            >
                <SearchIcon aria-hidden="true" />
            </button>
            {moreOpen && (
                <>
                    <div className="mn_ShellMore_scrim" aria-hidden="true" onClick={() => setMoreOpen(false)} />
                    <div ref={sheet} className="mn_ShellMore" role="dialog" aria-modal="true" aria-label="More">
                        {MORE_ROWS.map(({ key, label, Icon, noun }) => {
                            const count = counts[key] ?? 0;
                            return (
                                <button
                                    key={key}
                                    type="button"
                                    className="mn_ShellMore_row"
                                    data-nav={key}
                                    aria-label={named(label, count, noun)}
                                    onClick={() => choose(() => onSelect(key))}
                                >
                                    <Icon aria-hidden="true" />
                                    <span className="mn_ShellMore_label">{label}</span>
                                    <Badge count={count} tone="needs-you" />
                                </button>
                            );
                        })}
                        <button
                            type="button"
                            className="mn_ShellMore_row"
                            data-nav="settings"
                            onClick={() => choose(onSettings)}
                        >
                            <SettingsIcon aria-hidden="true" />
                            <span className="mn_ShellMore_label">Settings</span>
                        </button>
                    </div>
                </>
            )}
        </div>
    );
}
