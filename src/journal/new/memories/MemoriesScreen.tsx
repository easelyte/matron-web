/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Memories in the new look. The list shows each memory's one-line rule as the row title, with its
 * name and a type tag under it, in sections by scope (or by type under one scope tab); scope tabs,
 * a type filter and a search narrow it. The opened memory shows beside the list (wide) or in its
 * place (narrow), with Edit and Delete; Delete asks first. New memory and Edit open the editor,
 * which validates and saves through the same code as the current look's editor (memory-draft.ts).
 *
 * Wide and narrow come from a container query on the screen, so nothing here measures the window.
 * Ages are computed when the screen renders; nothing ticks them on a timer.
 */

import React, { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";

import { ChevronLeftIcon, ComposeIcon, Icon, SearchIcon, TrashIcon } from "../../icons";
import { lookAttribute } from "../../look";
import { MarkdownBody } from "../../markdown";
import { formatRelativeTime } from "../../tracker/format";
import { memoryTypeLabel } from "../../tracker/MemoriesList";
import {
    EVERY_SESSION_FOOTER,
    MEMORY_DESCRIPTION_MAX,
    MEMORY_TYPES,
    type MemoryWriter,
    SOME_SESSIONS_FOOTER,
    useMemoryDraft,
} from "../../tracker/memory-draft";
import {
    SCOPE_COORDINATOR,
    scopeContains,
    scopeLabel,
    scopePart,
    type ScopeSuggestions,
} from "../../tracker/memory-scope";
import type { Memory } from "../../types";
import { SearchCapsule } from "../primitives/primitives";
import { TrackerHeadArrows } from "../shell/HistoryArrows";
import {
    authorLabel,
    placeLabels,
    SCOPE_TABS,
    scopeTabCounts,
    toRow,
    TYPE_FILTERS,
    visibleScopeTabs,
    visibleSections,
    type ScopeTab,
    type TypeFilter,
} from "./model";
import "./memories.pcss";

export const LIST_WIDTH_KEY = "matron-list-width.memories";
const LIST_DEFAULT = 435;
const LIST_MIN = Math.min(280, LIST_DEFAULT);
const LIST_MAX = 640;

function clampWidth(width: number): number {
    return Math.min(LIST_MAX, Math.max(LIST_MIN, Math.round(width)));
}

function storedWidth(): number {
    try {
        const value = Number(window.localStorage.getItem(LIST_WIDTH_KEY));
        return value > 0 ? clampWidth(value) : LIST_DEFAULT;
    } catch {
        return LIST_DEFAULT;
    }
}

function saveWidth(width: number): void {
    try {
        if (width === LIST_DEFAULT) window.localStorage.removeItem(LIST_WIDTH_KEY);
        else window.localStorage.setItem(LIST_WIDTH_KEY, String(width));
    } catch {
        // Storage unavailable: the width holds for this page load only.
    }
}

function PlusIcon(): React.ReactElement {
    return (
        <Icon>
            <path d="M12 5v14M5 12h14" />
        </Icon>
    );
}

const NO_SUGGESTIONS: ScopeSuggestions = { box: [], repo: [] };

export interface MemoriesScreenProps {
    /** Sorted by name. Undefined until the first load lands. */
    memories: Memory[] | undefined;
    /** The open memory's name, "" for the new-memory form, undefined for none. */
    selectedName?: string;
    now: number;
    writer: MemoryWriter;
    suggestions?: ScopeSuggestions;
    onOpen: (name: string) => void;
    onNew: () => void;
    /** Back to the list (closes the open memory or the new-memory form). */
    onClose: () => void;
    /** A new memory was saved under this name. */
    onCreated: (name: string) => void;
    /** The list has not loaded: shown in place of the rows (loading, or a failed load with a retry). */
    listStatus?: { title: string; retry?: () => void };
    /** Notices above the rows (a failed refresh), each with an optional retry. */
    notices?: Array<{ text: string; retry?: () => void }>;
    initialQuery?: string;
    initialTab?: ScopeTab;
    /** Opens the open memory straight in the editor (screenshots and tests). */
    initialEditing?: boolean;
}

export function MemoriesScreen({
    memories,
    selectedName,
    now,
    writer,
    suggestions = NO_SUGGESTIONS,
    onOpen,
    onNew,
    onClose,
    onCreated,
    listStatus,
    notices,
    initialQuery = "",
    initialTab = "all",
    initialEditing = false,
}: MemoriesScreenProps): React.ReactElement {
    const [tab, setTab] = useState<ScopeTab>(initialTab);
    const [type, setType] = useState<TypeFilter>("all");
    const [query, setQuery] = useState(initialQuery);
    const [searchOpen, setSearchOpen] = useState(initialQuery !== "");
    const deferredQuery = useDeferredValue(query);
    const [listWidth, setListWidth] = useState(storedWidth);
    const drag = useRef<{ startX: number; startWidth: number } | null>(null);
    const searchBox = useRef<HTMLDivElement>(null);
    const [focusSearch, setFocusSearch] = useState(false);
    useEffect(() => {
        if (searchOpen && focusSearch) searchBox.current?.querySelector("input")?.focus();
    }, [searchOpen, focusSearch]);

    const list = memories ?? [];
    const counts = useMemo(() => scopeTabCounts(list), [list]);
    const tabs = visibleScopeTabs(counts, tab);
    const shown = useMemo(() => visibleSections(list, tab, type, deferredQuery), [list, tab, type, deferredQuery]);

    // A name no longer in the list (deleted elsewhere) shows the list, not a stale record.
    const selected =
        selectedName === undefined || memories === undefined
            ? undefined
            : selectedName === ""
              ? null
              : memories.find((memory) => memory.name === selectedName);
    const hasDetail = selected !== undefined;

    const resize = (width: number): void => {
        const next = clampWidth(width);
        setListWidth(next);
        saveWidth(next);
    };

    return (
        <div {...lookAttribute("new")} className="mn_MemoriesHost">
            <div
                className="mn_Memories"
                data-has-detail={hasDetail ? "true" : undefined}
                style={{ "--mn-mem-list-width": `${listWidth}px` } as React.CSSProperties}
            >
                <section className="mn_MemList" aria-label="Memories">
                    <header className="mn_MemHeader">
                        <h1 className="mn_MemHeader_title">Memories</h1>
                        {memories !== undefined && <span className="mn_MemHeader_count">{list.length}</span>}
                        <button type="button" className="mn_MemButton mn_MemButton_primary mn_MemNew" onClick={onNew}>
                            <PlusIcon />
                            New memory
                        </button>
                        <span className="mn_MemBarCapsule mn_Glass mn_Glass_capsule">
                            <button
                                type="button"
                                className="mn_MemBarCapsule_button"
                                aria-label="Search memories"
                                aria-expanded={searchOpen}
                                onClick={() => {
                                    setSearchOpen(true);
                                    setFocusSearch(true);
                                }}
                            >
                                <SearchIcon />
                            </button>
                            <button
                                type="button"
                                className="mn_MemBarCapsule_button"
                                aria-label="New memory"
                                onClick={onNew}
                            >
                                <PlusIcon />
                            </button>
                        </span>
                        {/* Back and Forward: on a phone in the installed window, in this page's own
                            header (the open memory's bar has them instead); elsewhere the tracker's
                            top bar carries them. */}
                        {!hasDetail && <TrackerHeadArrows />}
                    </header>
                    <div
                        ref={searchBox}
                        className="mn_MemSearch"
                        role="search"
                        data-open={searchOpen || query !== "" ? "true" : undefined}
                    >
                        <SearchCapsule
                            value={query}
                            onChange={setQuery}
                            placeholder="Search memories"
                            label="Memories search"
                            onCancel={() => {
                                setQuery("");
                                setSearchOpen(false);
                                setFocusSearch(false);
                            }}
                        />
                    </div>
                    <div className="mn_MemTabs" role="tablist" aria-label="Scope">
                        {tabs.map((id) => (
                            <button
                                key={id}
                                type="button"
                                role="tab"
                                aria-selected={tab === id}
                                data-tab={id}
                                className={`mn_MemTab${tab === id ? " mn_MemTab_selected" : ""}`}
                                onClick={() => setTab(id)}
                            >
                                {SCOPE_TABS.find((entry) => entry.id === id)!.label}
                                <span className="mn_MemTab_count">{counts[id]}</span>
                            </button>
                        ))}
                    </div>
                    <div className="mn_MemTypes" role="group" aria-label="Type">
                        <span className="mn_MemTypes_label" aria-hidden="true">
                            Type
                        </span>
                        {TYPE_FILTERS.map(({ id, label }) => (
                            <button
                                key={id}
                                type="button"
                                data-type={id}
                                aria-pressed={type === id}
                                className={`mn_MemType${type === id ? " mn_MemType_on" : ""}`}
                                onClick={() => setType(id)}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                    <div className="mn_MemScroll">
                        {notices?.map((notice) => (
                            <p key={notice.text} className="mn_MemNotice" role="status">
                                {notice.text}
                                {notice.retry && (
                                    <>
                                        {" "}
                                        <button type="button" className="mn_MemLink" onClick={notice.retry}>
                                            Try again
                                        </button>
                                    </>
                                )}
                            </p>
                        ))}
                        {listStatus ? (
                            <div className="mn_MemEmpty" role="status">
                                <p className="mn_MemEmpty_title">{listStatus.title}</p>
                                {listStatus.retry && (
                                    <button type="button" className="mn_MemLink" onClick={listStatus.retry}>
                                        Try again
                                    </button>
                                )}
                            </div>
                        ) : list.length === 0 ? (
                            <div className="mn_MemEmpty" role="status">
                                <p className="mn_MemEmpty_title">No memories yet</p>
                                <p className="mn_MemEmpty_body">
                                    Tell an agent a rule about how you want work done and it saves one here, or add one
                                    yourself.
                                </p>
                            </div>
                        ) : shown.length === 0 ? (
                            <div className="mn_MemEmpty" role="status">
                                <p className="mn_MemEmpty_title">No memories match</p>
                            </div>
                        ) : (
                            shown.map((section) => (
                                <section key={section.key} className="mn_MemSection" aria-label={section.label}>
                                    <h2 className="mn_MemSection_head">
                                        <span className="mn_MemSection_label">{section.label}</span>
                                        <span className="mn_MemSection_count">{section.memories.length}</span>
                                    </h2>
                                    <ul className="mn_MemRows" role="list">
                                        {section.memories.map((memory) => {
                                            const row = toRow(memory, now);
                                            const isSelected = memory.name === selectedName;
                                            return (
                                                <li key={memory.id}>
                                                    <button
                                                        type="button"
                                                        className={`mn_MemRow${isSelected ? " mn_MemRow_selected" : ""}`}
                                                        data-name={memory.name}
                                                        aria-current={isSelected ? "true" : undefined}
                                                        onClick={() => onOpen(memory.name)}
                                                    >
                                                        <span className="mn_MemRow_title">{row.title}</span>
                                                        <span className="mn_MemRow_time">{row.updated}</span>
                                                        <span className="mn_MemRow_meta">
                                                            <span className="mn_MemRow_name">{row.name}</span>
                                                            <span className="mn_MemPill">{row.typeLabel}</span>
                                                        </span>
                                                    </button>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                </section>
                            ))
                        )}
                    </div>
                </section>
                <div
                    className="mn_MemDivider"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize the list"
                    aria-valuemin={LIST_MIN}
                    aria-valuemax={LIST_MAX}
                    aria-valuenow={listWidth}
                    tabIndex={0}
                    onKeyDown={(event) => {
                        const step = event.key === "ArrowLeft" ? -16 : event.key === "ArrowRight" ? 16 : 0;
                        if (!step) return;
                        event.preventDefault();
                        resize(listWidth + step);
                    }}
                    onPointerDown={(event) => {
                        drag.current = { startX: event.clientX, startWidth: listWidth };
                        event.currentTarget.setPointerCapture?.(event.pointerId);
                    }}
                    onPointerMove={(event) => {
                        if (!drag.current) return;
                        setListWidth(clampWidth(drag.current.startWidth + event.clientX - drag.current.startX));
                    }}
                    onPointerUp={() => {
                        if (drag.current) saveWidth(listWidth);
                        drag.current = null;
                    }}
                    onDoubleClick={() => resize(LIST_DEFAULT)}
                />
                <section className="mn_MemDetail" aria-label="Memory">
                    {selected === undefined ? (
                        <p className="mn_MemDetail_none">Select a memory</p>
                    ) : (
                        <MemoryPane
                            key={selectedName}
                            memory={selected}
                            now={now}
                            writer={writer}
                            suggestions={suggestions}
                            onClose={onClose}
                            onCreated={onCreated}
                            initialEditing={initialEditing}
                        />
                    )}
                </section>
            </div>
        </div>
    );
}

/** The open memory: its view with Edit and Delete, or the editor (always, for a new memory). */
function MemoryPane({
    memory,
    now,
    writer,
    suggestions,
    onClose,
    onCreated,
    initialEditing,
}: {
    memory: Memory | null;
    now: number;
    writer: MemoryWriter;
    suggestions: ScopeSuggestions;
    onClose: () => void;
    onCreated: (name: string) => void;
    initialEditing: boolean;
}): React.ReactElement {
    const [editing, setEditing] = useState(initialEditing);
    if (memory === null) {
        return (
            <MemoryEditor
                memory={null}
                writer={writer}
                suggestions={suggestions}
                onCancel={onClose}
                onSaved={(name) => onCreated(name)}
            />
        );
    }
    if (editing) {
        return (
            <MemoryEditor
                memory={memory}
                writer={writer}
                suggestions={suggestions}
                onCancel={() => setEditing(false)}
                onSaved={() => setEditing(false)}
            />
        );
    }
    return <MemoryView memory={memory} now={now} writer={writer} onClose={onClose} onEdit={() => setEditing(true)} />;
}

function BackBar({
    title,
    onBack,
    backLabel,
    children,
}: {
    title: string;
    onBack: () => void;
    backLabel: string;
    children?: React.ReactNode;
}): React.ReactElement {
    return (
        <div className="mn_MemBar">
            <button
                type="button"
                className="mn_MemBar_back mn_Glass mn_Glass_capsule"
                aria-label={backLabel}
                onClick={onBack}
            >
                <ChevronLeftIcon />
            </button>
            <span className="mn_MemBar_title">{title}</span>
            {children}
            <TrackerHeadArrows />
        </div>
    );
}

function MemoryView({
    memory,
    now,
    writer,
    onClose,
    onEdit,
}: {
    memory: Memory;
    now: number;
    writer: MemoryWriter;
    onClose: () => void;
    onEdit: () => void;
}): React.ReactElement {
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const places = placeLabels(memory);

    const remove = async (): Promise<void> => {
        setBusy(true);
        const ok = await writer.deleteMemory(memory.name);
        setBusy(false);
        // On success the client closes the memory itself; a failure shows in the tracker's banner.
        if (!ok) setConfirming(false);
    };

    return (
        <article className="mn_MemView" data-name={memory.name}>
            <BackBar title="Memory" backLabel="Back to Memories" onBack={onClose}>
                <span className="mn_MemBarCapsule mn_MemBar_actions mn_Glass mn_Glass_capsule">
                    <button type="button" className="mn_MemBarCapsule_button" aria-label="Edit" onClick={onEdit}>
                        <ComposeIcon />
                    </button>
                    <button
                        type="button"
                        className="mn_MemBarCapsule_button"
                        aria-label="Delete"
                        disabled={busy}
                        onClick={() => setConfirming(true)}
                    >
                        <TrashIcon />
                    </button>
                </span>
            </BackBar>
            <div className="mn_MemView_scroll">
                <div className="mn_MemView_head">
                    <span className="mn_MemPill mn_MemPill_accent">{memoryTypeLabel(memory.type)}</span>
                    {places.map((place) => (
                        <span key={place} className="mn_MemPill">
                            {place}
                        </span>
                    ))}
                    <span className="mn_MemView_updated">
                        Updated {formatRelativeTime(memory.updated_at, now)} by {authorLabel(memory.updated_by)}
                    </span>
                    <span className="mn_MemView_actions">
                        <button type="button" className="mn_MemButton" onClick={onEdit}>
                            <ComposeIcon />
                            Edit
                        </button>
                        <button
                            type="button"
                            className="mn_MemButton mn_MemButton_quiet mn_MemButton_danger"
                            disabled={busy}
                            onClick={() => setConfirming(true)}
                        >
                            Delete
                        </button>
                    </span>
                </div>
                {confirming && (
                    <div className="mn_MemConfirm" role="alertdialog" aria-label="Delete this memory?">
                        <p className="mn_MemConfirm_text">
                            Delete this memory? Agents stop seeing it at their next session.
                        </p>
                        <div className="mn_MemConfirm_actions">
                            <button
                                type="button"
                                className="mn_MemButton"
                                disabled={busy}
                                onClick={() => setConfirming(false)}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="mn_MemButton mn_MemButton_dangerFill"
                                disabled={busy}
                                onClick={() => void remove()}
                            >
                                {busy ? "Deleting…" : "Delete"}
                            </button>
                        </div>
                    </div>
                )}
                <h2 className="mn_MemView_title">{memory.description}</h2>
                <p className="mn_MemView_name">{memory.name}</p>
                <div className="mn_MemView_body">
                    {memory.body.trim() ? (
                        <MarkdownBody text={memory.body} label="memory-notes" />
                    ) : (
                        <p className="mn_MemView_empty">No notes.</p>
                    )}
                </div>
                <dl className="mn_MemFacts">
                    <dt>Scope</dt>
                    <dd>{places.join(", ")}</dd>
                    <dt>Created</dt>
                    <dd>
                        {formatRelativeTime(memory.created_at, now)} by {authorLabel(memory.created_by)}
                    </dd>
                </dl>
            </div>
        </article>
    );
}

function MemoryEditor({
    memory,
    writer,
    suggestions,
    onCancel,
    onSaved,
}: {
    memory: Memory | null;
    writer: MemoryWriter;
    suggestions: ScopeSuggestions;
    onCancel: () => void;
    onSaved: (name: string) => void;
}): React.ReactElement {
    const draft = useMemoryDraft(memory, writer);
    const [notesMode, setNotesMode] = useState<"edit" | "preview">("edit");
    const id = useId();
    const isNew = memory === null;
    const { busy, places, typing, typedPart } = draft;

    const save = async (): Promise<void> => {
        if (await draft.save()) onSaved(draft.name);
    };

    return (
        <form
            className="mn_MemEditor"
            aria-label={isNew ? "New memory" : `Edit ${memory.name}`}
            onSubmit={(event) => {
                event.preventDefault();
                void save();
            }}
        >
            <BackBar
                title={isNew ? "New memory" : "Edit memory"}
                backLabel={isNew ? "Back to Memories" : "Back to the memory"}
                onBack={onCancel}
            />
            <div className="mn_MemView_scroll">
                <h2 className="mn_MemEditor_title">{isNew ? "New memory" : memory.name}</h2>

                {isNew && (
                    <div className="mn_MemField">
                        <label className="mn_MemField_label" htmlFor={`${id}-name`}>
                            Name
                        </label>
                        <input
                            id={`${id}-name`}
                            type="text"
                            className="mn_MemInput mn_MemInput_mono"
                            placeholder="avoid-elm-and-fir"
                            value={draft.name}
                            disabled={busy}
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            onChange={(event) => draft.setName(event.target.value)}
                        />
                    </div>
                )}

                <div className="mn_MemField">
                    <span className="mn_MemField_label" id={`${id}-type`}>
                        Type
                    </span>
                    <div className="mn_MemSegment" role="radiogroup" aria-labelledby={`${id}-type`}>
                        {MEMORY_TYPES.map((option) => (
                            <button
                                key={option}
                                type="button"
                                role="radio"
                                data-type={option}
                                aria-checked={draft.type === option}
                                disabled={busy}
                                onClick={() => draft.setType(option)}
                            >
                                {memoryTypeLabel(option)}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="mn_MemField">
                    <span className="mn_MemField_label" id={`${id}-scope`}>
                        Who it's for
                    </span>
                    <div className="mn_MemSegment" role="group" aria-labelledby={`${id}-scope`}>
                        {[false, true].map((some) => (
                            <button
                                key={String(some)}
                                type="button"
                                data-scope={some ? "some" : "every"}
                                aria-pressed={draft.someSessions === some}
                                disabled={busy}
                                onClick={() => draft.setSomeSessions(some)}
                            >
                                {some ? "Only some sessions" : "Every session"}
                            </button>
                        ))}
                    </div>
                    {draft.someSessions && (
                        <>
                            {places.length > 0 && (
                                <ul className="mn_MemPlaces">
                                    {places.map((place) => (
                                        <li key={place} className="mn_MemPill mn_MemPlace" data-place={place}>
                                            <span>{scopeLabel(place)}</span>
                                            <button
                                                type="button"
                                                className="mn_MemPlace_remove"
                                                aria-label={`Remove ${scopeLabel(place)}`}
                                                title="Remove"
                                                disabled={busy}
                                                onClick={() => draft.removePlace(place)}
                                            >
                                                ×
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                            {typing ? (
                                <div className="mn_MemTyped">
                                    <input
                                        type="text"
                                        className="mn_MemInput"
                                        aria-label={typing === "box" ? "Box name" : "Repo name"}
                                        placeholder={typing === "box" ? "box-a" : "web-app"}
                                        value={draft.typedName}
                                        disabled={busy}
                                        autoFocus
                                        autoCapitalize="none"
                                        autoCorrect="off"
                                        spellCheck={false}
                                        onChange={(event) => draft.setTypedName(event.target.value)}
                                        onKeyDown={(event) => {
                                            if (event.key === "Enter") {
                                                event.preventDefault();
                                                draft.addTyped();
                                            } else if (event.key === "Escape") {
                                                event.stopPropagation();
                                                draft.setTyping(null);
                                            }
                                        }}
                                    />
                                    <button
                                        type="button"
                                        className="mn_MemButton"
                                        disabled={busy || !typedPart || scopeContains(places, typedPart)}
                                        onClick={draft.addTyped}
                                    >
                                        Add
                                    </button>
                                    <button
                                        type="button"
                                        className="mn_MemButton mn_MemButton_quiet"
                                        disabled={busy}
                                        onClick={() => draft.setTyping(null)}
                                    >
                                        Cancel
                                    </button>
                                </div>
                            ) : (
                                <select
                                    className="mn_MemInput mn_MemAddPlace"
                                    aria-label="Add a place"
                                    value=""
                                    disabled={busy}
                                    onChange={(event) => draft.pick(event.target.value)}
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
                    )}
                    <span className="mn_MemField_help">
                        {draft.someSessions ? SOME_SESSIONS_FOOTER : EVERY_SESSION_FOOTER}
                    </span>
                </div>

                <div className="mn_MemField">
                    <label className="mn_MemField_label" htmlFor={`${id}-description`}>
                        Description
                    </label>
                    <input
                        id={`${id}-description`}
                        type="text"
                        className="mn_MemInput"
                        placeholder="The rule, in one line — this is what the Coordinator reads"
                        value={draft.description}
                        disabled={busy}
                        maxLength={MEMORY_DESCRIPTION_MAX}
                        aria-describedby={`${id}-count`}
                        onChange={(event) => draft.setDescription(event.target.value)}
                    />
                    <span id={`${id}-count`} className="mn_MemField_help mn_MemField_count">
                        {draft.description.length}/{MEMORY_DESCRIPTION_MAX}
                    </span>
                </div>

                <div className="mn_MemField">
                    <div className="mn_MemField_row">
                        <label className="mn_MemField_label" htmlFor={`${id}-notes`}>
                            Notes
                        </label>
                        <div className="mn_MemSegment mn_MemSegment_small" role="group" aria-label="Notes view">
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
                            id={`${id}-notes`}
                            className="mn_MemInput mn_MemTextarea"
                            placeholder="Why, and how to apply it (markdown)"
                            value={draft.body}
                            disabled={busy}
                            onChange={(event) => draft.setBody(event.target.value)}
                        />
                    ) : (
                        <div className="mn_MemView_body mn_MemPreview" role="region" aria-label="Notes preview">
                            {draft.body.trim() ? (
                                <MarkdownBody text={draft.body} label="memory-notes" />
                            ) : (
                                <p className="mn_MemView_empty">Nothing to preview yet.</p>
                            )}
                        </div>
                    )}
                </div>

                {draft.error && (
                    <p className="mn_MemError" role="alert">
                        {draft.error}
                    </p>
                )}
                <div className="mn_MemEditor_actions">
                    <button type="submit" className="mn_MemButton mn_MemButton_primary mn_MemSave" disabled={busy}>
                        {busy ? "Saving…" : "Save"}
                    </button>
                    <button
                        type="button"
                        className="mn_MemButton mn_MemButton_quiet"
                        disabled={busy}
                        onClick={onCancel}
                    >
                        Cancel
                    </button>
                </div>
            </div>
        </form>
    );
}
