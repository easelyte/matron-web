/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The memory editor's state and its save and delete, shared by the editor in both looks
 * (MemoryDetail in the current look, the new Memories screen in the new one), so the two validate
 * and write a memory the same way. The views decide where to go once a save or delete is done.
 *
 * "Who it's for" sets the memory's scope: every session, or some places (the Coordinator, repos,
 * boxes). The scope is sent only when it differs from the one the editor opened with, so saving
 * a memory whose scope an agent changed meanwhile keeps the agent's change.
 */

import { useState } from "react";

import type { MatronJournalClient } from "../client";
import { type Memory, type MemoryType, type MemoryWrite, utf8Length } from "../types";
import {
    INVALID_PLACE_ERROR,
    isValidScopeName,
    joinScope,
    memoryScope,
    SCOPE_GLOBAL,
    scopeContains,
    scopeError,
    scopeParts,
    scopePart,
    type ScopeKind,
} from "./memory-scope";

export const MEMORY_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const MEMORY_DESCRIPTION_MAX = 200;
export const MEMORY_BODY_MAX_BYTES = 8192;
export const MEMORY_TYPES: MemoryType[] = ["feedback", "user", "project", "reference"];

export const EVERY_SESSION_FOOTER = "Every agent session sees this memory.";
export const SOME_SESSIONS_FOOTER =
    "Only sessions in these places see it: the Coordinator, sessions working in a repo, or sessions on a box.";
export const NO_PLACES_ERROR = "Add at least one place, or choose Every session.";

/** The scope the "Who it's for" controls describe, or null when "Only some sessions" has no places. */
export function draftScope(someSessions: boolean, places: readonly string[]): string | null {
    if (!someSessions) return SCOPE_GLOBAL;
    return places.length === 0 ? null : joinScope(places);
}

/** The first validation failure for a memory form, or null when the fields are acceptable. */
export function memoryFormError(fields: {
    name: string;
    description: string;
    body: string;
    scope?: string | null;
}): string | null {
    if (!MEMORY_NAME_RE.test(fields.name)) {
        return "Name must be lowercase letters, digits and dashes (up to 64), starting with a letter or digit.";
    }
    const description = fields.description.trim();
    if (!description) return "Description is required.";
    if (description.length > MEMORY_DESCRIPTION_MAX) {
        return `Description must be at most ${MEMORY_DESCRIPTION_MAX} characters.`;
    }
    if (/[\r\n\u2028\u2029]/.test(description)) return "Description must be a single line.";
    if (utf8Length(fields.body) > MEMORY_BODY_MAX_BYTES) {
        return "Body must be at most 8 KB.";
    }
    if (fields.scope === null) return NO_PLACES_ERROR;
    if (fields.scope !== undefined) return scopeError(fields.scope);
    return null;
}

export interface MemoryDraft {
    isNew: boolean;
    name: string;
    setName: (value: string) => void;
    type: MemoryType;
    setType: (value: MemoryType) => void;
    description: string;
    setDescription: (value: string) => void;
    body: string;
    setBody: (value: string) => void;
    busy: boolean;
    error: string | null;
    someSessions: boolean;
    setSomeSessions: (value: boolean) => void;
    places: string[];
    removePlace: (place: string) => void;
    /** The kind of place being typed in, or null when the Add a place menu shows. */
    typing: ScopeKind | null;
    setTyping: (kind: ScopeKind | null) => void;
    typedName: string;
    setTypedName: (value: string) => void;
    /** The typed place as a scope part, or null while the typed name is not a valid one. */
    typedPart: string | null;
    addTyped: () => void;
    /** The Add a place menu: a place goes straight into the list; "type:box|repo" opens a field. */
    pick: (value: string) => void;
    /** Validates and saves; true once the journal took it. */
    save: () => Promise<boolean>;
    /** Deletes the memory; true once the journal took it. */
    remove: () => Promise<boolean>;
}

/** The client calls the editor makes. */
export type MemoryWriter = Pick<MatronJournalClient, "saveMemory" | "deleteMemory" | "getSnapshot">;

export function useMemoryDraft(memory: Memory | null, client: MemoryWriter): MemoryDraft {
    const [name, setName] = useState(memory?.name ?? "");
    const [type, setType] = useState<MemoryType>(memory?.type ?? "feedback");
    const [description, setDescription] = useState(memory?.description ?? "");
    const [body, setBody] = useState(memory?.body ?? "");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // The scope the editor opened with: a save sends `scope` only when the picks differ from it.
    const [openedScope] = useState(() => memoryScope(memory));
    const [someSessions, setSomeSessions] = useState(() => openedScope !== SCOPE_GLOBAL);
    const [places, setPlaces] = useState<string[]>(() => (openedScope === SCOPE_GLOBAL ? [] : scopeParts(openedScope)));
    const [typing, setTyping] = useState<ScopeKind | null>(null);
    const [typedName, setTypedName] = useState("");

    const isNew = memory === null;

    const save = async (): Promise<boolean> => {
        // A name still in the "Type a … name" field counts as added: Save must not drop it. The name is
        // checked on its own first, since a comma in it would read as more places once joined into the
        // scope; a repeated one is refused by the scope rules.
        const pending = someSessions && typing ? typedName.trim() : "";
        const typed = pending ? scopePart(typing!, pending) : null;
        const chosen = typed ? [...places, typed] : places;
        const scope = draftScope(someSessions, chosen);
        const problem =
            pending && !isValidScopeName(pending)
                ? INVALID_PLACE_ERROR
                : memoryFormError({ name, description, body, scope });
        if (problem) {
            setError(problem);
            return false;
        }
        // PUT is an upsert: a new-memory form must not silently replace a memory (an agent's, say)
        // that already has this name. Check the loaded list; the editor for it is one tap away.
        if (isNew && (client.getSnapshot().memories ?? []).some((existing) => existing.name === name)) {
            setError(`A memory named "${name}" already exists — open it from the list to change it.`);
            return false;
        }
        setError(null);
        setBusy(true);
        const write: MemoryWrite = { description: description.trim(), body, type };
        if (scope !== null && scope !== openedScope) write.scope = scope;
        const ok = await client.saveMemory(name, write);
        setBusy(false);
        return ok;
    };

    const typedPart = typing && isValidScopeName(typedName.trim()) ? scopePart(typing, typedName.trim()) : null;

    const addTyped = (): void => {
        if (busy || !typedPart || scopeContains(places, typedPart)) return;
        setPlaces([...places, typedPart]);
        setTyping(null);
    };

    const pick = (value: string): void => {
        if (value === "type:box" || value === "type:repo") {
            setTypedName("");
            setTyping(value === "type:box" ? "box" : "repo");
        } else if (value && !scopeContains(places, value)) {
            setPlaces([...places, value]);
        }
    };

    const remove = async (): Promise<boolean> => {
        if (!memory) return false;
        setBusy(true);
        const ok = await client.deleteMemory(memory.name);
        setBusy(false);
        return ok;
    };

    return {
        isNew,
        name,
        setName,
        type,
        setType,
        description,
        setDescription,
        body,
        setBody,
        busy,
        error,
        someSessions,
        setSomeSessions,
        places,
        removePlace: (place) => setPlaces(places.filter((p) => p !== place)),
        typing,
        setTyping,
        typedName,
        setTypedName,
        typedPart,
        addTyped,
        pick,
        save,
        remove,
    };
}
