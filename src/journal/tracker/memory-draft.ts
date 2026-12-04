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
 * Unsaved edits are never dropped without a word: `dirty` says the form differs from the memory it
 * opened, the page asks before it unloads while it does, and an editor that goes away while dirty
 * (the history arrows, a look or tab switch, anything the view cannot ask about first) keeps its
 * draft for this page load: the next editor for the same memory opens with it and says so.
 *
 * A save first reloads the list. If the memory changed since the editor opened (the journal has no
 * version or If-Match on PUT, so updated_at is the check), it is not written: the editor says so
 * and offers Reload or Overwrite. If the memory is gone (deleted elsewhere), the form stays and a
 * save creates it again, with its whole scope.
 *
 * "Who it's for" sets the memory's scope: every session, or some places (the Coordinator, repos,
 * boxes). The scope is sent only when it differs from the one the editor opened with, so saving
 * a memory whose scope an agent changed meanwhile keeps the agent's change.
 */

import { useEffect, useRef, useState } from "react";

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

export const CHANGED_SINCE_OPENED = "Changed since you opened it.";
export const DELETED_ELSEWHERE =
    "This memory was deleted elsewhere. Your text is still here: Save creates it again, or copy what you need.";
export const RESTORED_DRAFT = "Unsaved changes from earlier are back.";
export const SAVE_FAILED = "Couldn't save this memory. Check the connection and try again.";

/** The form's fields, as compared for `dirty` and kept for a draft that was left unsaved. */
interface Fields {
    name: string;
    type: MemoryType;
    description: string;
    body: string;
    someSessions: boolean;
    places: string[];
    typing: ScopeKind | null;
    typedName: string;
}

function fieldsOf(memory: Memory | null): Fields {
    const scope = memoryScope(memory);
    return {
        name: memory?.name ?? "",
        type: memory?.type ?? "feedback",
        description: memory?.description ?? "",
        body: memory?.body ?? "",
        someSessions: scope !== SCOPE_GLOBAL,
        places: scope === SCOPE_GLOBAL ? [] : scopeParts(scope),
        typing: null,
        typedName: "",
    };
}

function sameFields(a: Fields, b: Fields): boolean {
    return (
        a.name === b.name &&
        a.type === b.type &&
        a.description === b.description &&
        a.body === b.body &&
        a.someSessions === b.someSessions &&
        (!a.someSessions || a.places.join(",") === b.places.join(",")) &&
        (!a.someSessions || !a.typing || a.typedName.trim() === "")
    );
}

/** Drafts left unsaved, per user and memory id ("new" for the new-memory form), for this page load only. */
const drafts = new Map<string, Fields>();

/** Forgets every kept draft (tests, and a sign-out). */
export function clearMemoryDrafts(): void {
    drafts.clear();
}

/** Per signed-in user, so a draft never shows to the next account signed in on this page. */
function draftKey(memory: Memory | null, client: Pick<MemoryWriter, "getSnapshot">): string {
    const user = client.getSnapshot().session?.username ?? "";
    return `${user}\n${memory ? `id:${memory.id}` : "new"}`;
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
    /** The form differs from the memory it opened (or, for a new one, from an empty form). */
    dirty: boolean;
    /** The memory changed on the journal since the editor opened: Reload or Overwrite. */
    conflict: boolean;
    /** The memory is no longer on the journal: a save creates it again. */
    gone: boolean;
    /** The form opened with a draft left unsaved earlier. */
    restored: boolean;
    /** Validates and saves; true once the journal took it. */
    save: () => Promise<boolean>;
    /** Saves over the newer version (after a conflict). */
    overwrite: () => Promise<boolean>;
    /** Drops the edits and loads the memory as it is now (after a conflict). */
    reload: () => void;
    /** Drops the edits for good: leaving the editor keeps no draft. */
    discard: () => void;
    /** Drops a restored draft and shows the memory as saved. */
    discardRestored: () => void;
    /** Deletes the memory; true once the journal took it. */
    remove: () => Promise<boolean>;
}

/** The client calls the editor makes. */
export type MemoryWriter = Pick<MatronJournalClient, "saveMemory" | "deleteMemory" | "getSnapshot" | "loadMemories">;

export function useMemoryDraft(
    memory: Memory | null,
    client: MemoryWriter,
    options: {
        /** The view knows the memory is gone from the list (deleted elsewhere while open). */
        gone?: boolean;
    } = {},
): MemoryDraft {
    const key = draftKey(memory, client);
    // What the form compares against: the memory as opened (or as reloaded after a conflict).
    const [base, setBase] = useState(() => fieldsOf(memory));
    const [kept] = useState(() => drafts.get(key));
    const start = kept ?? base;
    const [name, setName] = useState(start.name);
    const [type, setType] = useState<MemoryType>(start.type);
    const [description, setDescription] = useState(start.description);
    const [body, setBody] = useState(start.body);
    const [someSessions, setSomeSessions] = useState(start.someSessions);
    const [places, setPlaces] = useState<string[]>(start.places);
    const [typing, setTyping] = useState<ScopeKind | null>(start.typing);
    const [typedName, setTypedName] = useState(start.typedName);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [restored, setRestored] = useState(kept !== undefined);
    // The version the editor opened (or reloaded), to catch an edit made elsewhere meanwhile.
    const [opened, setOpened] = useState(() => ({ scope: memoryScope(memory), updatedAt: memory?.updated_at }));
    const [conflict, setConflict] = useState(false);
    const [goneSeen, setGoneSeen] = useState(false);
    const gone = memory !== null && (options.gone === true || goneSeen);

    const isNew = memory === null;
    const fields: Fields = { name, type, description, body, someSessions, places, typing, typedName };
    const dirty = !sameFields(fields, base);

    // Leaving while dirty keeps the draft for the next editor of this memory, unless it was saved
    // or discarded.
    const latest = useRef({ fields, dirty, settled: false });
    latest.current = { ...latest.current, fields, dirty };
    useEffect(() => {
        latest.current.settled = false;
        return () => {
            if (latest.current.dirty && !latest.current.settled) drafts.set(key, latest.current.fields);
            else drafts.delete(key);
        };
    }, [key]);

    useEffect(() => {
        if (!dirty) return undefined;
        const onBeforeUnload = (event: BeforeUnloadEvent): void => {
            event.preventDefault();
            // Older browsers show the prompt only when returnValue is set.
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", onBeforeUnload);
        return () => window.removeEventListener("beforeunload", onBeforeUnload);
    }, [dirty]);

    const fill = (next: Fields): void => {
        setName(next.name);
        setType(next.type);
        setDescription(next.description);
        setBody(next.body);
        setSomeSessions(next.someSessions);
        setPlaces(next.places);
        setTyping(next.typing);
        setTypedName(next.typedName);
    };

    const settle = (): void => {
        latest.current.settled = true;
        drafts.delete(key);
    };

    const write = async (force: boolean): Promise<boolean> => {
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
        let recreate = gone;
        if (!isNew && !force && !gone) {
            // The journal has no version check on PUT: compare the freshly loaded record with the one
            // the editor opened, so a save never silently replaces a newer edit.
            await client.loadMemories();
            const list = client.getSnapshot().memories;
            // No list to compare with (never loaded): nothing to check against.
            const live = list?.find((existing) => existing.name === name);
            if (list && !live) {
                setGoneSeen(true);
                setBusy(false);
                setError(DELETED_ELSEWHERE);
                return false;
            }
            if (live && live.updated_at !== opened.updatedAt) {
                setBusy(false);
                setConflict(true);
                return false;
            }
        }
        if (force && !isNew && !(client.getSnapshot().memories ?? []).some((m) => m.name === name)) recreate = true;
        const out: MemoryWrite = { description: description.trim(), body, type };
        // A memory created again gets its whole scope: the journal would make it global otherwise.
        if (scope !== null && (recreate || scope !== opened.scope)) out.scope = scope;
        const ok = await client.saveMemory(name, out);
        setBusy(false);
        if (ok) {
            settle();
            setConflict(false);
        } else {
            setError(SAVE_FAILED);
        }
        return ok;
    };

    const reload = (): void => {
        const live = (client.getSnapshot().memories ?? []).find((existing) => existing.name === name);
        if (!live) return;
        const next = fieldsOf(live);
        setBase(next);
        fill(next);
        setOpened({ scope: memoryScope(live), updatedAt: live.updated_at });
        setConflict(false);
        setRestored(false);
        setError(null);
    };

    const discardRestored = (): void => {
        fill(base);
        setRestored(false);
        drafts.delete(key);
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
        if (ok) settle();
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
        dirty,
        conflict,
        gone,
        restored,
        save: () => write(false),
        overwrite: () => write(true),
        reload,
        discard: settle,
        discardRestored,
        remove,
    };
}

/** Is a draft of this memory (null: the new-memory form) kept from an editor left unsaved? */
export function hasMemoryDraft(memory: Memory | null, client: Pick<MemoryWriter, "getSnapshot">): boolean {
    return drafts.has(draftKey(memory, client));
}
