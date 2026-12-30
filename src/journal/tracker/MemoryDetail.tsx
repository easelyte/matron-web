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
import type { Memory, MemoryType } from "../types";
import { formatRelativeTime } from "./format";
import {
    CHANGED_SINCE_OPENED,
    DELETED_ELSEWHERE,
    EVERY_SESSION_FOOTER,
    MEMORY_DESCRIPTION_MAX,
    RESTORED_DRAFT,
    MEMORY_TYPES,
    SOME_SESSIONS_FOOTER,
    useMemoryDraft,
} from "./memory-draft";
import {
    memoryScope,
    SCOPE_COORDINATOR,
    scopeContains,
    scopeLabel,
    scopePart,
    scopeSummary,
    type ScopeSuggestions,
} from "./memory-scope";
import { memoryTypeLabel } from "./MemoriesList";
import { TrackerHeadArrows } from "../new/shell/HistoryArrows";

export {
    draftScope,
    EVERY_SESSION_FOOTER,
    MEMORY_BODY_MAX_BYTES,
    MEMORY_DESCRIPTION_MAX,
    MEMORY_NAME_RE,
    memoryFormError,
    NO_PLACES_ERROR,
    SOME_SESSIONS_FOOTER,
} from "./memory-draft";

// The released app shows the new Memories; these styles are for the look switch in tests and fixtures.
if (process.env.MATRON_FIXTURES !== "false") require("./memory-detail.pcss");

const NO_SUGGESTIONS: ScopeSuggestions = { box: [], repo: [] };

export function MemoryDetail({
    memory,
    client,
    onBack,
    suggestions = NO_SUGGESTIONS,
    gone = false,
}: {
    /** The memory being edited, or null for the new-memory form. */
    memory: Memory | null;
    client: MatronJournalClient;
    onBack: () => void;
    /** Box and repo names the Add a place menu offers. */
    suggestions?: ScopeSuggestions;
    /** The memory is no longer in the list (deleted elsewhere while open): the form stays. */
    gone?: boolean;
}): React.ReactElement {
    const draft = useMemoryDraft(memory, client, { gone });
    const isNew = memory === null;
    const {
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
        typing,
        setTyping,
        typedName,
        setTypedName,
        typedPart,
        addTyped,
        pick,
    } = draft;
    const [confirmingDelete, setConfirmingDelete] = useState(false);
    const [confirmingLeave, setConfirmingLeave] = useState(false);
    const [notesMode, setNotesMode] = useState<"edit" | "preview">("edit");

    // Back asks first while there are unsaved edits.
    const back = (): void => {
        if (draft.dirty) setConfirmingLeave(true);
        else onBack();
    };

    const save = async (): Promise<void> => {
        if (await draft.save()) {
            if (isNew) client.openTrackerMemory(name);
            else onBack();
        }
    };

    const overwrite = async (): Promise<void> => {
        if (await draft.overwrite()) {
            if (isNew) client.openTrackerMemory(name);
            else onBack();
        }
    };

    const remove = async (): Promise<void> => {
        if (await draft.remove()) onBack();
        else setConfirmingDelete(false);
    };

    return (
        <div className="mj_TrackerDetail mj_TrackerMemoryForm">
            <div className="mj_TrackerDetail_head">
                <button type="button" className="mj_TrackerTextButton" onClick={back}>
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

                {confirmingLeave ? (
                    <div className="mj_TrackerConfirm" role="alertdialog" aria-label="Discard changes?">
                        <p className="mj_TrackerConfirm_title">Discard changes? Your edits are not saved.</p>
                        <div className="mj_TrackerConfirm_actions">
                            <button
                                type="button"
                                className="mj_TrackerTextButton"
                                data-action="keep-editing"
                                onClick={() => setConfirmingLeave(false)}
                            >
                                Keep editing
                            </button>
                            <button
                                type="button"
                                className="mj_TrackerButton mj_TrackerButton_danger"
                                data-action="discard"
                                onClick={() => {
                                    draft.discard();
                                    onBack();
                                }}
                            >
                                Discard
                            </button>
                        </div>
                    </div>
                ) : null}
                {draft.restored ? (
                    <div className="mj_TrackerStaleNotice" role="status" data-notice="restored">
                        {RESTORED_DRAFT}{" "}
                        <button type="button" className="mj_TrackerTextButton" onClick={draft.discardRestored}>
                            Discard them
                        </button>
                    </div>
                ) : null}
                {draft.gone ? (
                    <div className="mj_TrackerStaleNotice" role="status" data-notice="gone">
                        {DELETED_ELSEWHERE}
                    </div>
                ) : null}
                {draft.conflict ? (
                    <div className="mj_TrackerConfirm" role="alert" data-notice="conflict">
                        <p className="mj_TrackerConfirm_title">{CHANGED_SINCE_OPENED}</p>
                        <div className="mj_TrackerConfirm_actions">
                            <button
                                type="button"
                                className="mj_TrackerTextButton"
                                data-action="reload"
                                disabled={busy}
                                onClick={draft.reload}
                            >
                                Reload
                            </button>
                            <button
                                type="button"
                                className="mj_TrackerButton"
                                data-action="overwrite"
                                disabled={busy}
                                onClick={() => void overwrite()}
                            >
                                Overwrite
                            </button>
                        </div>
                    </div>
                ) : null}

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
                                                    onClick={() => draft.removePlace(place)}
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
