/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useLayoutEffect, useRef, useState } from "react";

import { ChevronDownIcon } from "../../icons";
import { PopoverMenu } from "../primitives/primitives";
import { TABS, type ForYouTab } from "./model";

type Tab = (typeof TABS)[number];

interface TabSizes {
    width: number;
    gap: number;
    more: number;
    tabs: number[];
}

function splitTabs(sizes: TabSizes | null, selected: ForYouTab): { visible: Tab[]; overflow: Tab[] } {
    if (!sizes) {
        // Keep the selected tab in place while the observer gets its first measurement.
        const visible = typeof ResizeObserver === "function" ? TABS.filter(({ id }) => id === selected) : [...TABS];
        return { visible, overflow: [] };
    }
    const { width, gap, more, tabs } = sizes;
    const available = TABS.flatMap((tab, index) => (tabs[index] > 0 ? [{ tab, width: tabs[index] }] : []));
    const total = available.reduce((sum, entry) => sum + entry.width, gap * (available.length - 1));
    if (total <= width) return { visible: available.map(({ tab }) => tab), overflow: [] };

    let used = more;
    let end = 0;
    while (end < available.length && used + gap + available[end].width <= width) {
        used += gap + available[end++].width;
    }

    const active = available.findIndex(({ tab }) => tab.id === selected);
    const swap = active >= end;
    if (swap) {
        // Swap in the active tab. If it's wider, give it as many slots as it needs.
        while (end > 0) {
            used -= gap + available[--end].width;
            if (used + gap + available[active].width <= width) break;
        }
    }
    const visible = available.slice(0, end).map(({ tab }) => tab);
    if (swap) visible.push(available[active].tab);
    return { visible, overflow: available.map(({ tab }) => tab).filter((tab) => !visible.includes(tab)) };
}

function moreLabel(count: number): React.ReactNode {
    return (
        <>
            More <span className="mn_FyTab_count">{count}</span>
            <ChevronDownIcon aria-hidden="true" />
        </>
    );
}

export function ForYouTabs({
    selected,
    counts,
    onSelect,
}: {
    selected: ForYouTab;
    counts: Record<ForYouTab, number | null>;
    onSelect: (tab: ForYouTab) => void;
}): React.ReactElement {
    const strip = useRef<HTMLDivElement>(null);
    const measureRow = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const focusSelected = useRef(false);
    const [sizes, setSizes] = useState<TabSizes | null>(null);
    const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
    const { visible, overflow } = splitTabs(sizes, selected);

    useLayoutEffect(() => {
        const el = strip.current;
        const row = measureRow.current;
        if (!el || !row || typeof ResizeObserver !== "function") return;
        const children = [...row.children];
        let width = 0;
        const observer = new ResizeObserver((entries = []) => {
            const nextWidth = entries.find((entry) => entry.target === el)?.contentRect.width ?? width;
            if (!nextWidth) {
                if (width) setMenuAt(null);
                width = 0;
                return;
            }
            if (nextWidth === width && entries.every((entry) => entry.target === el)) return;
            width = nextWidth;

            // Batch the reads after layout. The measurement row never changes when tabs move.
            const gap = Number.parseFloat(getComputedStyle(el).columnGap) || 0;
            const [more, ...tabs] = children.map((child) => child.getBoundingClientRect().width);
            setSizes({ width, gap, more, tabs });
        });
        observer.observe(el);
        for (const child of children) observer.observe(child);
        return () => observer.disconnect();
    }, []);

    useLayoutEffect(() => {
        if (menuAt && !overflow.length) {
            setMenuAt(null);
            focusSelected.current = true;
        }
        if (focusSelected.current) {
            focusSelected.current = false;
            strip.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus({
                preventScroll: true,
            });
        }
    }, [menuAt, overflow.length, selected]);

    const tabLabel = ({ id, label }: Tab): React.ReactNode => (
        <>
            {label}
            {counts[id] !== null && <span className="mn_FyTab_count">{counts[id]}</span>}
        </>
    );

    return (
        <div className="mn_FyTabs" ref={strip}>
            <div
                className="mn_FyTabs_visible"
                role="tablist"
                aria-label="For you lists"
                onKeyDown={(event) => {
                    const index = visible.findIndex(({ id }) => id === selected);
                    const last = visible.length - 1;
                    const destinations: Record<string, number> = {
                        ArrowRight: (index + 1) % visible.length,
                        ArrowLeft: (index + last) % visible.length,
                        Home: 0,
                        End: last,
                    };
                    const next = destinations[event.key];
                    if (next === undefined) return;
                    event.preventDefault();
                    if (next === index || !visible[next]) return;
                    focusSelected.current = true;
                    onSelect(visible[next].id);
                }}
            >
                {visible.map((tab) => (
                    <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={selected === tab.id}
                        tabIndex={selected === tab.id ? 0 : -1}
                        data-tab={tab.id}
                        className={`mn_FyTab${selected === tab.id ? " mn_FyTab_selected" : ""}`}
                        onClick={() => onSelect(tab.id)}
                    >
                        {tabLabel(tab)}
                    </button>
                ))}
            </div>
            {overflow.length > 0 && (
                <button
                    ref={trigger}
                    type="button"
                    className="mn_FyTabs_more"
                    aria-label={`More For you lists (${overflow.length} hidden)`}
                    aria-haspopup="menu"
                    aria-expanded={menuAt !== null}
                    onClick={(event) => {
                        const { right, bottom } = event.currentTarget.getBoundingClientRect();
                        if (menuAt) trigger.current?.focus();
                        setMenuAt(menuAt ? null : { x: right, y: bottom });
                    }}
                >
                    {moreLabel(overflow.length)}
                </button>
            )}
            <div className="mn_FyTabs_measure" ref={measureRow} aria-hidden="true">
                <span className="mn_FyTabMeasure mn_FyTabs_more">{moreLabel(TABS.length - 1)}</span>
                {TABS.map((tab) => (
                    <span
                        key={tab.id}
                        className={`mn_FyTabMeasure${selected === tab.id ? " mn_FyTab_selected" : ""}`}
                        data-tab={tab.id}
                    >
                        {tabLabel(tab)}
                    </span>
                ))}
            </div>
            {menuAt && overflow.length > 0 && (
                <PopoverMenu
                    at={menuAt}
                    align="end"
                    anchor={trigger}
                    label="More For you lists"
                    items={overflow.map(({ id, label }) => ({
                        label: counts[id] === null ? label : `${label} ${counts[id]}`,
                        onSelect: () => {
                            focusSelected.current = true;
                            onSelect(id);
                        },
                    }))}
                    onClose={(reason) => {
                        setMenuAt(null);
                        if (reason === "escape") trigger.current?.focus();
                    }}
                />
            )}
        </div>
    );
}
