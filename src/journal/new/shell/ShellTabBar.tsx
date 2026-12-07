/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new app frame's phone tab bar (design shell spec SH-5), shown under 600 wide in place of
 * the rail: a floating glass capsule with Coordinator, For you, Chats and More, and a detached
 * Search circle at its end. More opens a page with the other destinations, carrying the same
 * counts as their rail tiles (SH-4). The parent owns the routing; this component only reports
 * taps. CSS shows it only under 600 wide; shell-layout.ts says on which pages. The parent also
 * says whether it shows right now (`visible`), so More closes when the bar goes away.
 */

import { PrototypeIcon } from "../prototype-icon";
import React, { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

import type { NavKey } from "../../NavRail";
import {
    ChannelLinesIcon,
    CoordinatorIcon,
    ChatBubbleIcon,
    InboxTrayIcon,
    LensIcon,
    LayersIcon,
    MemoryMarkIcon,
    BoxesIcon,
} from "./rail-icons";
import { registerMorePage, type ShellTab } from "./shell-layout";
import { MoreNavigationContext } from "./routes";

export { NewNavRail } from "./NewNavRail";

import "../legacy-palette.pcss";
import "./shell.pcss";
import "./shell-phone.pcss";

type IconComponent = (props: React.SVGProps<SVGSVGElement>) => React.ReactElement;

export interface ShellTabBarProps {
    tab: ShellTab;
    /** Whether the bar is on screen: its page shows it and the window is phone-wide. */
    visible: boolean;
    counts: Partial<Record<NavKey, number>>;
    coordinatorUnread: number;
    /** Whether the Coordinator tab is offered (the rail's rule: only with a Coordinator chat or chooser). */
    coordinator: boolean;
    /** Whether More offers Channels (the Channels screen in the new look). */
    channels?: boolean;
    onCoordinator: () => void;
    onSelect: (key: NavKey) => void;
    onSettings: () => void;
    onMore?: () => void;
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

type MoreRow = { key: NavKey; label: string; Icon: IconComponent; noun: string; tone: "needs-you" | "unread" };

/** Channels' row, after Memories: its badge counts unread posts, which More's own badge leaves out. */
const CHANNELS_ROW: MoreRow = {
    key: "channels",
    label: "Channels",
    Icon: ChannelLinesIcon,
    noun: "unread",
    tone: "unread",
};

const MORE_ROWS: ReadonlyArray<MoreRow> = [
    { key: "projects", label: "Projects", Icon: LayersIcon, noun: "need you", tone: "needs-you" },
    { key: "memories", label: "Memories", Icon: MemoryMarkIcon, noun: "need you", tone: "needs-you" },
    { key: "ops", label: "Boxes", Icon: BoxesIcon, noun: "", tone: "needs-you" },
];

/** A normal page: focus starts at its title, then follows the rows and tab bar. */
function MorePage({
    children,
    restoreFocus,
}: {
    children: React.ReactNode;
    restoreFocus: () => void;
}): React.ReactElement {
    const page = useRef<HTMLElement>(null);
    const title = useRef<HTMLHeadingElement>(null);
    useLayoutEffect(() => {
        title.current?.focus();
        const node = page.current;
        return () => {
            if (node?.contains(document.activeElement)) restoreFocus();
        };
    }, [restoreFocus]);
    return (
        <section
            ref={page}
            className="mn_ShellMore"
            data-look="new"
            aria-labelledby="mn-more-title"
            onKeyDown={(event) => {
                if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(".mn_ShellMore_row")];
                const index = rows.indexOf(document.activeElement as HTMLButtonElement);
                const next = event.key === "ArrowDown" ? index + 1 : index - 1;
                if (!rows[next]) return;
                event.preventDefault();
                rows[next].focus();
            }}
        >
            <h1 ref={title} tabIndex={-1} id="mn-more-title" className="mn_ShellMore_title">
                More
            </h1>
            <div className="mn_ShellMore_rows">{children}</div>
        </section>
    );
}

export function ShellTabBar({
    tab,
    visible,
    counts,
    coordinatorUnread,
    coordinator,
    channels = false,
    onCoordinator,
    onSelect,
    onSettings,
    onMore,
}: ShellTabBarProps): React.ReactElement {
    const rows = channels ? [...MORE_ROWS.slice(0, 2), CHANNELS_ROW, ...MORE_ROWS.slice(2)] : MORE_ROWS;
    const navigation = useContext(MoreNavigationContext);
    const [localMoreOpen, setLocalMoreOpen] = useState(false);
    const moreOpen = navigation?.more ?? localMoreOpen;
    const openLocalMore = useCallback(() => setLocalMoreOpen(true), []);
    const openMore = navigation?.openMore ?? openLocalMore;
    const moreButton = useRef<HTMLButtonElement>(null);
    const restoreFocus = useCallback(() => moreButton.current?.focus(), []);
    const moreCount = MORE_ROWS.reduce((sum, row) => sum + (counts[row.key] ?? 0), 0);
    // Channels' unread posts badge More too, or an alert would show nowhere on a phone. What needs
    // you wins the badge; unread channel posts show when nothing does. The name says both.
    const moreUnread = channels ? (counts.channels ?? 0) : 0;
    const moreLabel = [
        "More",
        ...(moreCount > 0 ? [`${moreCount} need you`] : []),
        ...(moreUnread > 0 ? [`${moreUnread} unread`] : []),
    ].join(", ");

    // A hidden bar (a wider window, or a page without it) takes its page with it.
    useEffect(() => {
        if (!visible) setLocalMoreOpen(false);
    }, [visible]);
    const pageOpen = moreOpen && visible;
    const activeTab = pageOpen ? "more" : tab;

    // While shown, the bar lets other screens open More (Projects' phone Back goes there).
    useEffect(() => {
        if (!visible) return undefined;
        registerMorePage(openMore);
        return () => registerMorePage(null);
    }, [visible, openMore]);

    const backFromMore = navigation?.backFromMore;
    useEffect(() => {
        if (!pageOpen) return;
        const onKey = (event: KeyboardEvent): void => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.preventDefault();
            if (backFromMore) backFromMore();
            else setLocalMoreOpen(false);
            moreButton.current?.focus();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [pageOpen, backFromMore]);

    const choose = (run: () => void): void => {
        run();
        navigation?.leaveMore();
        setLocalMoreOpen(false);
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
            aria-current={activeTab === key ? "page" : undefined}
            aria-label={named(label, count, noun)}
            onClick={(event) => {
                if (pageOpen) event.currentTarget.focus();
                onClick();
            }}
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
        <>
            {pageOpen && (
                <MorePage restoreFocus={restoreFocus}>
                    {rows.map(({ key, label, Icon, noun, tone }) => {
                        const count = counts[key] ?? 0;
                        return (
                            <button
                                key={key}
                                type="button"
                                className="mn_ShellMore_row"
                                data-nav={key}
                                aria-label={named(label, count, noun)}
                                onClick={() => {
                                    moreButton.current?.focus();
                                    choose(() => onSelect(key));
                                }}
                            >
                                <span className="mn_ShellMore_glyph" aria-hidden="true">
                                    <Icon />
                                    <Badge count={count} tone={tone} />
                                </span>
                                <span className="mn_ShellMore_label">
                                    {label}
                                    {key === "projects" && <small>Weeks view and project pages</small>}
                                    {key === "channels" && <small>Alerts and Digests</small>}
                                </span>
                                <PrototypeIcon name="chevR" className="mn_ShellMore_chevron" />
                            </button>
                        );
                    })}
                    <button
                        type="button"
                        className="mn_ShellMore_row"
                        data-nav="settings"
                        aria-label="Settings"
                        onClick={() => {
                            moreButton.current?.focus();
                            choose(onSettings);
                        }}
                    >
                        <span className="mn_ShellMore_glyph" aria-hidden="true">
                            <PrototypeIcon name="gear" />
                        </span>
                        <span className="mn_ShellMore_label">
                            Settings<small>Account, notifications, devices</small>
                        </span>
                        <PrototypeIcon name="chevR" className="mn_ShellMore_chevron" />
                    </button>
                </MorePage>
            )}
            <div className="mn_ShellTabBarHost" data-testid="shell-tab-bar">
                <nav className="mn_ShellTabBar" aria-label="Sections">
                    {coordinator &&
                        tabButton(
                            "coordinator",
                            "Coordinator",
                            CoordinatorIcon,
                            coordinatorUnread,
                            "unread",
                            "unread",
                            () => choose(onCoordinator),
                        )}
                    {tabButton(
                        "for-you",
                        "For you",
                        InboxTrayIcon,
                        counts.decisions ?? 0,
                        "need you",
                        "needs-you",
                        () => choose(() => onSelect("decisions")),
                    )}
                    {tabButton("chats", "Chats", ChatBubbleIcon, counts.conversations ?? 0, "unread", "unread", () =>
                        choose(() => onSelect("conversations")),
                    )}
                    <button
                        ref={moreButton}
                        type="button"
                        className="mn_ShellTab"
                        data-tab="more"
                        aria-current={activeTab === "more" ? "page" : undefined}
                        aria-label={moreLabel}
                        onClick={() => {
                            onMore?.();
                            openMore();
                        }}
                    >
                        <span className="mn_ShellTab_icon" aria-hidden="true">
                            <PrototypeIcon name="more" />
                            {moreCount > 0 ? (
                                <Badge count={moreCount} tone="needs-you" />
                            ) : (
                                <Badge count={moreUnread} tone="unread" />
                            )}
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
                    aria-current={activeTab === "search" ? "page" : undefined}
                    onClick={(event) => {
                        if (pageOpen) event.currentTarget.focus();
                        choose(() => onSelect("search"));
                    }}
                >
                    <LensIcon aria-hidden="true" />
                </button>
            </div>
        </>
    );
}
