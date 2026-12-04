/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * A memory's scope: which sessions see it. `global` (every session), `coordinator`, `repo:<name>`,
 * `box:<name>`, or a comma-separated list of up to 8 of these, where `global` stands alone. The
 * rules mirror the journal's, so the editor refuses a scope the server would refuse, with a reason.
 */

import type { Memory } from "../types";

export const SCOPE_GLOBAL = "global";
export const SCOPE_COORDINATOR = "coordinator";
export const SCOPE_MAX_LENGTH = 512;
export const SCOPE_MAX_PARTS = 8;
const NAME_RE = /^[A-Za-z0-9_.-]{1,123}$/;

export type ScopeKind = "repo" | "box";

/** The forms a scope lists, in order. An absent or empty scope reads as `global`. */
export function scopeParts(scope: string | undefined | null): string[] {
    return scope ? scope.split(",") : [SCOPE_GLOBAL];
}

/** The scope for these forms: `global` when there are none. */
export function joinScope(parts: readonly string[]): string {
    return parts.length === 0 ? SCOPE_GLOBAL : parts.join(",");
}

/** A memory's scope, `global` when the journal sent none (one that predates scopes). */
export function memoryScope(memory: Pick<Memory, "scope"> | null | undefined): string {
    return memory?.scope || SCOPE_GLOBAL;
}

export function isGlobalScope(scope: string | undefined | null): boolean {
    const parts = scopeParts(scope);
    return parts.length === 1 && parts[0] === SCOPE_GLOBAL;
}

/** `repo:web-app` → `{kind: "repo", name: "web-app"}`; null for `global`, `coordinator` or anything else. */
export function scopeKindAndName(part: string): { kind: ScopeKind; name: string } | null {
    const colon = part.indexOf(":");
    if (colon < 0) return null;
    const kind = part.slice(0, colon);
    if (kind !== "repo" && kind !== "box") return null;
    return { kind, name: part.slice(colon + 1) };
}

export function scopePart(kind: ScopeKind, name: string): string {
    return `${kind}:${name}`;
}

/** A repo or box name the journal accepts: 1 to 123 of `A-Z a-z 0-9 _ . -`. */
export function isValidScopeName(name: string): boolean {
    return NAME_RE.test(name);
}

function isValidPart(part: string): boolean {
    if (part === SCOPE_GLOBAL || part === SCOPE_COORDINATOR) return true;
    const parsed = scopeKindAndName(part);
    return parsed !== null && isValidScopeName(parsed.name);
}

/** The same form twice? Repo and box names compare without case, as the journal matches them. */
export function scopeContains(parts: readonly string[], part: string): boolean {
    const lower = part.toLowerCase();
    return parts.some((existing) => existing.toLowerCase() === lower);
}

export const INVALID_PLACE_ERROR =
    "Each place must be the Coordinator, a repo or a box, named with letters, digits, dots, dashes and underscores.";

/** What is wrong with a scope, or null when the journal would accept it. */
export function scopeError(scope: string): string | null {
    const parts = scopeParts(scope);
    if (!parts.every(isValidPart)) {
        return INVALID_PLACE_ERROR;
    }
    if (parts.length > SCOPE_MAX_PARTS) return `A memory can be for at most ${SCOPE_MAX_PARTS} places.`;
    if (parts.length > 1 && parts.includes(SCOPE_GLOBAL)) return `"Every session" can't be combined with other places.`;
    if (new Set(parts.map((part) => part.toLowerCase())).size !== parts.length) {
        return "Each place can be listed only once.";
    }
    if (scope.length > SCOPE_MAX_LENGTH) return `The scope must be at most ${SCOPE_MAX_LENGTH} characters.`;
    return null;
}

/** One form in words: "Every session", "Coordinator", "repo web-app", "box box-a". */
export function scopeLabel(part: string): string {
    if (part === SCOPE_GLOBAL) return "Every session";
    if (part === SCOPE_COORDINATOR) return "Coordinator";
    const parsed = scopeKindAndName(part);
    return parsed ? `${parsed.kind} ${parsed.name}` : part;
}

/** The whole scope in words, for the list: "Every session", or "Coordinator, repo web-app". */
export function scopeSummary(scope: string | undefined | null): string {
    return scopeParts(scope).map(scopeLabel).join(", ");
}

/** Sorted without case, each name once, invalid names dropped. */
function tidyNames(names: Iterable<string>): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const name of names) {
        if (!isValidScopeName(name) || seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        out.push(name);
    }
    return out.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

/** The names the editor's Add a place menu offers. */
export interface ScopeSuggestions {
    box: string[];
    repo: string[];
}

/**
 * Boxes: the user's own agent boxes plus any box another memory names. Repos: the repos other
 * memories name (the web app has no list of repos of its own).
 */
export function scopeSuggestions(memories: readonly Memory[], boxNames: readonly string[]): ScopeSuggestions {
    const used = (kind: ScopeKind): string[] =>
        memories.flatMap((memory) =>
            scopeParts(memoryScope(memory))
                .map(scopeKindAndName)
                .filter((parsed): parsed is { kind: ScopeKind; name: string } => parsed?.kind === kind)
                .map((parsed) => parsed.name),
        );
    return { box: tidyNames([...boxNames, ...used("box")]), repo: tidyNames(used("repo")) };
}
