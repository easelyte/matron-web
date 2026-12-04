/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new Memories screen's model: which scope tab and type filter a memory falls in, the search,
 * and the sections the list shows. Pure functions over the client's Memory records.
 */

import { formatRelativeTime, oneLine } from "../../tracker/format";
import { memoryTypeLabel } from "../../tracker/MemoriesList";
import { memoryScope, SCOPE_COORDINATOR, SCOPE_GLOBAL, scopeKindAndName, scopeParts } from "../../tracker/memory-scope";
import type { Memory, MemoryType } from "../../types";

export type ScopeTab = "all" | "global" | "coordinator" | "repo" | "box";
export type TypeFilter = "all" | MemoryType;

export const SCOPE_TABS: ReadonlyArray<{ id: ScopeTab; label: string }> = [
    { id: "all", label: "All" },
    { id: "global", label: "Global" },
    { id: "coordinator", label: "Coordinator" },
    { id: "repo", label: "Repo" },
    { id: "box", label: "Box" },
];

export const TYPE_FILTERS: ReadonlyArray<{ id: TypeFilter; label: string }> = [
    { id: "all", label: "All" },
    { id: "feedback", label: memoryTypeLabel("feedback") },
    { id: "user", label: memoryTypeLabel("user") },
    { id: "project", label: memoryTypeLabel("project") },
    { id: "reference", label: memoryTypeLabel("reference") },
];

/** Does the memory show under this scope tab? A memory for several places shows under each. */
export function inScopeTab(memory: Memory, tab: ScopeTab): boolean {
    if (tab === "all") return true;
    const parts = scopeParts(memoryScope(memory));
    if (tab === "global") return parts.includes(SCOPE_GLOBAL);
    if (tab === "coordinator") return parts.includes(SCOPE_COORDINATOR);
    return parts.some((part) => scopeKindAndName(part)?.kind === tab);
}

export function scopeTabCounts(memories: readonly Memory[]): Record<ScopeTab, number> {
    const counts = { all: 0, global: 0, coordinator: 0, repo: 0, box: 0 } as Record<ScopeTab, number>;
    for (const memory of memories) {
        for (const { id } of SCOPE_TABS) if (inScopeTab(memory, id)) counts[id] += 1;
    }
    return counts;
}

/** The scope tabs to show: All and Global always, the rest when a memory is in them or one is open. */
export function visibleScopeTabs(counts: Record<ScopeTab, number>, open: ScopeTab): ScopeTab[] {
    return SCOPE_TABS.map(({ id }) => id).filter(
        (id) => id === "all" || id === "global" || id === open || counts[id] > 0,
    );
}

/** One place in the words the design uses for a pill or section: "Global", "Repo: web-app". */
export function placeLabel(part: string): string {
    if (part === SCOPE_GLOBAL) return "Global";
    if (part === SCOPE_COORDINATOR) return "Coordinator";
    const parsed = scopeKindAndName(part);
    if (!parsed) return part;
    return `${parsed.kind === "repo" ? "Repo" : "Box"}: ${parsed.name}`;
}

/** The memory's places as labels, in the order the scope lists them. */
export function placeLabels(memory: Memory): string[] {
    return scopeParts(memoryScope(memory)).map(placeLabel);
}

export function matchesQuery(memory: Memory, query: string): boolean {
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    return `${memory.description} ${memory.name} ${memory.body}`.toLowerCase().includes(needle);
}

export interface MemoryRowModel {
    name: string;
    title: string;
    typeLabel: string;
    updated: string;
}

export function toRow(memory: Memory, now: number): MemoryRowModel {
    return {
        name: memory.name,
        title: oneLine(memory.description),
        typeLabel: memoryTypeLabel(memory.type),
        updated: formatRelativeTime(memory.updated_at, now),
    };
}

export interface MemorySection {
    key: string;
    label: string;
    memories: Memory[];
}

function scopeRank(scope: string): number {
    if (scope === SCOPE_GLOBAL) return 0;
    if (scope === SCOPE_COORDINATOR) return 1;
    return 2;
}

/**
 * The list's sections. Under All: one per scope (Global, Coordinator, then each other scope by
 * name). Under one scope tab: one per type, in the type filter's order. Empty sections are left out;
 * within a section the client's name order holds.
 */
export function sections(memories: readonly Memory[], tab: ScopeTab): MemorySection[] {
    if (tab === "all") {
        const byScope = new Map<string, Memory[]>();
        for (const memory of memories) {
            const scope = memoryScope(memory);
            byScope.set(scope, [...(byScope.get(scope) ?? []), memory]);
        }
        return [...byScope.entries()]
            .sort(([a], [b]) => scopeRank(a) - scopeRank(b) || a.localeCompare(b))
            .map(([scope, list]) => ({
                key: `scope:${scope}`,
                label: scopeParts(scope).map(placeLabel).join(", "),
                memories: list,
            }));
    }
    return TYPE_FILTERS.filter((filter): filter is { id: MemoryType; label: string } => filter.id !== "all")
        .map(({ id, label }) => ({
            key: `type:${id}`,
            label,
            memories: memories.filter((memory) => memory.type === id),
        }))
        .filter((section) => section.memories.length > 0);
}

/** The rows the list shows for this tab, type filter and query, in sections. */
export function visibleSections(
    memories: readonly Memory[],
    tab: ScopeTab,
    type: TypeFilter,
    query: string,
): MemorySection[] {
    const shown = memories.filter(
        (memory) => inScopeTab(memory, tab) && (type === "all" || memory.type === type) && matchesQuery(memory, query),
    );
    return sections(shown, tab);
}

export function authorLabel(by: "user" | "agent"): string {
    return by === "user" ? "you" : "an agent";
}
