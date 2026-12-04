/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The memory editor — one form for an existing memory (name fixed, body/description/type editable,
 * delete behind a confirm) and for a new one (name editable). Validation mirrors the journal's
 * (kebab-case name ≤64, one-line description ≤200, body ≤8192 bytes) so a bad value is refused
 * with a reason before a request goes out. A save is PUT /memories/:name — the whole memory, so the
 * body is always sent back. Fetching + mutation live on the client.
 *
 * "Who it's for" sets the memory's scope: every session, or some places (the Coordinator, repos,
 * boxes). The scope is sent only when it differs from the one the editor opened with, so saving
 * a memory whose scope an agent changed meanwhile keeps the agent's change.
 */

import React, { useState } from "react";
import { MarkdownBody } from "../markdown";

import type { MatronJournalClient } from "../client";
import { type Memory, type MemoryType, type MemoryWrite, utf8Length } from "../types";
import { formatRelativeTime } from "./format";
import {
    INVALID_PLACE_ERROR,
    isValidScopeName,
    joinScope,
    memoryScope,
    SCOPE_COORDINATOR,
    SCOPE_GLOBAL,
    scopeContains,
    scopeError,
    scopeLabel,
    scopeParts,
    scopePart,
    scopeSummary,
    type ScopeKind,
    type ScopeSuggestions,
} from "./memory-scope";
import { memoryTypeLabel } from "./MemoriesList";
import { TrackerHeadArrows } from "../new/shell/HistoryArrows";

export const MEMORY_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const MEMORY_DESCRIPTION_MAX = 200;
export const MEMORY_BODY_MAX_BYTES = 8192;
const MEMORY_TYPES: MemoryType[] = ["feedback", "user", "project", "reference"];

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

const NO_SUGGESTIONS: ScopeSuggestions = { box: [], repo: [] };

export function MemoryDetail({
    memory,
    client,
    onBack,
    suggestions = NO_SUGGESTIONS,
}: {
    /** The memory being edited, or null for the new-memory form. */
    memory: Memory | null;
    client: MatronJournalClient;
    onBack: () => void;
    /** Box and repo names the Add a place menu offers. */
    suggestions?: ScopeSuggestions;
}): React.ReactElement {
    const [name, setName] = useState(memory?.name ?? "");
    const [type, setType] = useState<MemoryType>(memory?.type ?? "feedback");
    const [description, setDescription] = useState(memory?.description ?? "");
    const [body, setBody] = useState(memory?.body ?? "");
    const [busy, setBusy] = useState(false);
    const [confirmingDelete, setConfirmingDelete] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notesMode, setNotesMode] = useState<"edit" | "preview">("edit");
    // The scope the editor opened with: a save sends `scope` only when the picks differ from it.
    const [openedScope] = useState(() => memoryScope(memory));
    const [someSessions, setSomeSessions] = useState(() => openedScope !== SCOPE_GLOBAL);
    const [places, setPlaces] = useState<string[]>(() => (openedScope === SCOPE_GLOBAL ? [] : scopeParts(openedScope)));
    const [typing, setTyping] = useState<ScopeKind | null>(null);
    const [typedName, setTypedName] = useState("");

    const isNew = memory === null;

    const save = async (): Promise<void> => {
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
            return;
        }
        // PUT is an upsert: a new-memory form must not silently replace a memory (an agent's, say)
        // that already has this name. Check the loaded list; the editor for it is one tap away.
        if (isNew && (client.getSnapshot().memories ?? []).some((existing) => existing.name === name)) {
            setError(`A memory named "${name}" already exists — open it from the list to change it.`);
            return;
        }
        setError(null);
        setBusy(true);
        const write: MemoryWrite = { description: description.trim(), body, type };
        if (scope !== null && scope !== openedScope) write.scope = scope;
        const ok = await client.saveMemory(name, write);
        setBusy(false);
        if (ok) {
            if (isNew) client.openTrackerMemory(name);
            else onBack();
        }
    };

    const typedPart = typing && isValidScopeName(typedName.trim()) ? scopePart(typing, typedName.trim()) : null;

    const addTyped = (): void => {
        if (busy || !typedPart || scopeContains(places, typedPart)) return;
        setPlaces([...places, typedPart]);
        setTyping(null);
    };

    // The Add a place menu: a place goes straight into the list; "Type a … name" opens a field.
    const pick = (value: string): void => {
        if (value === "type:box" || value === "type:repo") {
            setTypedName("");
            setTyping(value === "type:box" ? "box" : "repo");
        } else if (value && !scopeContains(places, value)) {
            setPlaces([...places, value]);
        }
    };

    const remove = async (): Promise<void> => {
        if (!memory) return;
        setBusy(true);
        const ok = await client.deleteMemory(memory.name);
        setBusy(false);
        if (ok) onBack();
        else setConfirmingDelete(false);
    };

    return (
        <div className="mj_TrackerDetail mj_TrackerMemoryForm">
            <div className="mj_TrackerDetail_head">
                <button type="button" className="mj_TrackerTextButton" onClick={onBack}>
                    ‹ Memories
                </button>
                <TrackerHeadArrows />
            </div>
            <div className="mj_TrackerDetail_scroll">
                <header className="mj_TrackerSection">
                    <h2 className="mj_TrackerSection_header">{isNew ? "New memory" : memory.name}</h2>
                    {memory ? (
                        <p className="mj_TrackerCaption">
                            {memoryTypeLabel(memory.type)} · {scopeSummary(memoryScope(memory))} · saved{" "}
                            {formatRelativeTime(memory.created_at)} by{" "}
                            {memory.created_by === "user" ? "you" : "an agent"}, updated{" "}
                            {formatRelativeTime(memory.updated_at)} by{" "}
                            {memory.updated_by === "user" ? "you" : "an agent"}
                        </p>
                    ) : null}
                </header>

                <section className="mj_TrackerSection">
                    {isNew ? (
                        <label className="mj_TrackerMemoryForm_field">
                            <span className="mj_TrackerMemoryForm_label">Name</span>
                            <input
                                type="text"
                                className="mj_TrackerInput"
                                placeholder="avoid-elm-and-fir"
                                value={name}
                                disabled={busy}
                                autoCapitalize="none"
                                autoCorrect="off"
                                spellCheck={false}
                                onChange={(event) => setName(event.target.value)}
                            />
                        </label>
                    ) : null}
                    <label className="mj_TrackerMemoryForm_field">
                        <span className="mj_TrackerMemoryForm_label">Type</span>
                        <select
                            className="mj_TrackerInput"
                            value={type}
                            disabled={busy}
                            onChange={(event) => setType(event.target.value as MemoryType)}
                        >
                            {MEMORY_TYPES.map((option) => (
                                <option key={option} value={option}>
                                    {memoryTypeLabel(option)}
                                </option>
                            ))}
                        </select>
                    </label>
                    <div className="mj_TrackerMemoryForm_field mj_TrackerMemoryScope">
                        <div className="mj_TrackerMemoryForm_notesHead">
                            <span className="mj_TrackerMemoryForm_label" id="mj-memory-scope-label">
                                Who it's for
                            </span>
                            <div className="mj_TrackerSegment" role="group" aria-labelledby="mj-memory-scope-label">
                                {[false, true].map((some) => (
                                    <button
                                        key={String(some)}
                                        type="button"
                                        data-scope={some ? "some" : "every"}
                                        aria-pressed={someSessions === some}
                                        disabled={busy}
                                        onClick={() => setSomeSessions(some)}
                                    >
                                        {some ? "Only some sessions" : "Every session"}
                                    </button>
                                ))}
                            </div>
                        </div>
                        {someSessions ? (
                            <>
                                {places.length > 0 ? (
                                    <ul className="mj_TrackerMemoryScope_places">
                                        {places.map((place) => (
                                            <li key={place} className="mj_TrackerMemoryScope_place" data-place={place}>
                                                <span>{scopeLabel(place)}</span>
                                                <button
                                                    type="button"
                                                    className="mj_TrackerTextButton mj_TrackerMemoryScope_remove"
                                                    aria-label={`Remove ${scopeLabel(place)}`}
                                                    title="Remove"
                                                    disabled={busy}
                                                    onClick={() => setPlaces(places.filter((p) => p !== place))}
                                                >
                                                    Remove
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                ) : null}
                                {typing ? (
                                    <div className="mj_TrackerMemoryScope_typed">
                                        <input
                                            type="text"
                                            className="mj_TrackerInput"
                                            aria-label={typing === "box" ? "Box name" : "Repo name"}
                                            placeholder={typing === "box" ? "box-a" : "web-app"}
                                            value={typedName}
                                            disabled={busy}
                                            autoFocus
                                            autoCapitalize="none"
                                            autoCorrect="off"
                                            spellCheck={false}
                                            onChange={(event) => setTypedName(event.target.value)}
                                            onKeyDown={(event) => {
                                                if (event.key === "Enter") {
                                                    event.preventDefault();
                                                    addTyped();
                                                } else if (event.key === "Escape") {
                                                    setTyping(null);
                                                }
                                            }}
                                        />
                                        <button
                                            type="button"
                                            className="mj_TrackerButton"
                                            disabled={busy || !typedPart || scopeContains(places, typedPart)}
                                            onClick={addTyped}
                                        >
                                            Add
                                        </button>
                                        <button
                                            type="button"
                                            className="mj_TrackerTextButton"
                                            disabled={busy}
                                            onClick={() => setTyping(null)}
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                ) : (
                                    <select
                                        className="mj_TrackerInput mj_TrackerMemoryScope_add"
                                        aria-label="Add a place"
                                        value=""
                                        disabled={busy}
                                        onChange={(event) => pick(event.target.value)}
                                    >
                                        <option value="">Add a place…</option>
                                        {scopeContains(places, SCOPE_COORDINATOR) ? null : (
                                            <option value={SCOPE_COORDINATOR}>The Coordinator</option>
                                        )}
                                        {(["box", "repo"] as const).map((kind) => (
                                            <optgroup key={kind} label={kind === "box" ? "A box" : "A repo"}>
                                                {suggestions[kind]
                                                    .filter((name) => !scopeContains(places, scopePart(kind, name)))
                                                    .map((name) => (
                                                        <option key={name} value={scopePart(kind, name)}>
                                                            {name}
                                                        </option>
                                                    ))}
                                                <option value={`type:${kind}`}>
                                                    {kind === "box" ? "Type a box name…" : "Type a repo name…"}
                                                </option>
                                            </optgroup>
                                        ))}
                                    </select>
                                )}
                            </>
                        ) : null}
                        <span className="mj_TrackerMemoryScope_footer">
                            {someSessions ? SOME_SESSIONS_FOOTER : EVERY_SESSION_FOOTER}
                        </span>
                    </div>
                    <div className="mj_TrackerMemoryForm_field">
                        <label className="mj_TrackerMemoryForm_label" htmlFor="mj-memory-description">
                            Description
                        </label>
                        <input
                            id="mj-memory-description"
                            type="text"
                            className="mj_TrackerInput"
                            placeholder="The rule, in one line — this is what the Coordinator reads"
                            value={description}
                            disabled={busy}
                            maxLength={MEMORY_DESCRIPTION_MAX}
                            aria-describedby="mj-memory-description-count"
                            onChange={(event) => setDescription(event.target.value)}
                        />
                        <span id="mj-memory-description-count" className="mj_TrackerMemoryForm_counter">
                            {description.length}/{MEMORY_DESCRIPTION_MAX}
                        </span>
                    </div>
                    {/* Mac: notes with an Edit / Preview switch (the editor is mono, the preview renders markdown). */}
                    <div className="mj_TrackerMemoryForm_field">
                        <div className="mj_TrackerMemoryForm_notesHead">
                            <label className="mj_TrackerMemoryForm_label" htmlFor="mj-memory-notes">
                                Notes
                            </label>
                            <div className="mj_TrackerSegment" role="group" aria-label="Notes view">
                                {(["edit", "preview"] as const).map((mode) => (
                                    <button
                                        key={mode}
                                        type="button"
                                        data-mode={mode}
                                        aria-pressed={notesMode === mode}
                                        onClick={() => setNotesMode(mode)}
                                    >
                                        {mode === "edit" ? "Edit" : "Preview"}
                                    </button>
                                ))}
                            </div>
                        </div>
                        {notesMode === "edit" ? (
                            <textarea
                                id="mj-memory-notes"
                                className="mj_TrackerTextarea"
                                placeholder="Why, and how to apply it (markdown)"
                                value={body}
                                disabled={busy}
                                onChange={(event) => setBody(event.target.value)}
                            />
                        ) : (
                            <div
                                className="mj_TrackerMemoryForm_preview mj_TrackerProse"
                                role="region"
                                aria-label="Notes preview"
                            >
                                {body.trim() ? (
                                    <MarkdownBody text={body} label="memory-notes" />
                                ) : (
                                    <p className="mj_TrackerCaption">Nothing to preview yet.</p>
                                )}
                            </div>
                        )}
                    </div>
                    {error ? (
                        <p className="mj_TrackerMemoryForm_error" role="alert">
                            {error}
                        </p>
                    ) : null}
                    <div className="mj_TrackerConfirm_actions">
                        <button
                            type="button"
                            className="mj_TrackerButton mj_TrackerMemoryForm_save"
                            disabled={busy}
                            onClick={() => void save()}
                        >
                            {busy ? "Saving…" : "Save"}
                        </button>
                    </div>
                </section>

                {memory ? (
                    <section className="mj_TrackerSection">
                        {confirmingDelete ? (
                            <div className="mj_TrackerConfirm">
                                <p className="mj_TrackerConfirm_title">Delete this memory?</p>
                                <div className="mj_TrackerConfirm_actions">
                                    <button
                                        type="button"
                                        className="mj_TrackerTextButton"
                                        disabled={busy}
                                        onClick={() => setConfirmingDelete(false)}
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="button"
                                        className="mj_Btn mj_Btn_danger mj_TrackerButton mj_TrackerButton_danger"
                                        disabled={busy}
                                        onClick={() => void remove()}
                                    >
                                        {busy ? "Deleting…" : "Delete"}
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <button
                                type="button"
                                className="mj_TrackerTextButton mj_TrackerMemoryForm_delete"
                                disabled={busy}
                                onClick={() => setConfirmingDelete(true)}
                            >
                                Delete memory
                            </button>
                        )}
                    </section>
                ) : null}
            </div>
        </div>
    );
}
