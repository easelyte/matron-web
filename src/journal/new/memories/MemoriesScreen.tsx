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

import { ScreenEmpty } from "../primitives/ScreenEmpty";
import React, {
    useCallback,
    useDeferredValue,
    useEffect,
    useId,
    useLayoutEffect,
    lazy,
    Suspense,
    useMemo,
    useRef,
    useState,
} from "react";

import { ChevronLeftIcon, ComposeIcon, Icon, SearchIcon, TrashIcon } from "../../icons";
import { lookAttribute } from "../../look";
import { MarkdownBody, RichTextContext } from "../../markdown";
import { formatRelativeTime } from "../../tracker/format";
import { memoryTypeLabel } from "../../tracker/memory-label";
import {
    CHANGED_SINCE_OPENED,
    DELETED_ELSEWHERE,
    EVERY_SESSION_FOOTER,
    hasMemoryDraft,
    MEMORY_DESCRIPTION_MAX,
    RESTORED_DRAFT,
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
import { PillButton, SearchCapsule, Sheet } from "../primitives/primitives";
import { DetailBack } from "../shell/BackHistory";
import { ShellHistoryArrows, TrackerHeadArrows, TrackerHeadStacked } from "../shell/HistoryArrows";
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
import type { BoxNotesSource } from "./box-memories-model";
import { usePersistedSplit } from "../../use-persisted-split";
import "../legacy-palette.pcss";
import "../rich-text.pcss";
import "./memories.pcss";

const BoxNotes = lazy(() => import("./BoxNotes"));

export const LIST_WIDTH_KEY = "matron-list-width.memories";
const LIST_DEFAULT = 435;
const LIST_MIN = Math.min(280, LIST_DEFAULT);
/** The room the detail keeps beside the list: the list never grows past the screen's width less this. */
export const DETAIL_MIN = 416;
/** At this screen width and under, the list and the open memory stack (memories.pcss, `@container mem`). */
const STACKED_MAX = 700;

function clampWidth(width: number, max = Infinity): number {
    return Math.min(Math.max(LIST_MIN, max), Math.max(LIST_MIN, Math.round(width)));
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
    boxNotes?: BoxNotesSource;
    visible?: boolean;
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
    boxNotes,
    visible = true,
    initialQuery = "",
    initialTab = "all",
    initialEditing = false,
}: MemoriesScreenProps): React.ReactElement {
    const [tab, setTab] = useState<ScopeTab>(initialTab);
    const [boxTab, setBoxTab] = useState(false);
    const [boxCount, setBoxCount] = useState<number>();
    const boxTabButton = useRef<HTMLButtonElement>(null);
    const [boxDetail, setBoxDetail] = useState(false);
    const [detailHost, setDetailHost] = useState<HTMLElement | null>(null);
    const [type, setType] = useState<TypeFilter>("all");
    const [query, setQuery] = useState(initialQuery);
    const [searchOpen, setSearchOpen] = useState(initialQuery !== "");
    const deferredQuery = useDeferredValue(query);
    // The widest the list may be: the screen's width less the detail's minimum (none until measured).
    const screen = useRef<HTMLDivElement>(null);
    const [maxWidth, setMaxWidth] = useState(Infinity);
    // The narrow layout (memories.pcss, `@container mem`): an open memory takes the list's place.
    const [stacked, setStacked] = useState(false);
    useLayoutEffect(() => {
        const node = screen.current;
        if (!node) return undefined;
        const measure = (): void => {
            if (node.clientWidth > 0) setMaxWidth(node.clientWidth - DETAIL_MIN);
            setStacked(node.clientWidth > 0 && node.clientWidth <= STACKED_MAX);
        };
        measure();
        window.addEventListener("resize", measure);
        const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : undefined;
        observer?.observe(node);
        return () => {
            window.removeEventListener("resize", measure);
            observer?.disconnect();
        };
    }, []);
    useLayoutEffect(() => {
        if (!boxTab) return;
        const strip = boxTabButton.current?.parentElement;
        if (strip && strip.scrollWidth > strip.clientWidth) strip.scrollLeft = strip.scrollWidth;
    }, [boxTab, boxCount, stacked]);
    const split = usePersistedSplit(LIST_WIDTH_KEY, LIST_DEFAULT, (width) => clampWidth(width, maxWidth));
    const listWidth = split.width;
    const searchBox = useRef<HTMLDivElement>(null);
    const [focusSearch, setFocusSearch] = useState(false);
    useEffect(() => {
        if (searchOpen && focusSearch) searchBox.current?.querySelector("input")?.focus();
    }, [searchOpen, focusSearch]);

    const list = memories ?? [];
    const counts = useMemo(() => scopeTabCounts(list), [list]);
    const tabs = visibleScopeTabs(counts, tab);
    const shown = useMemo(() => visibleSections(list, tab, type, deferredQuery), [list, tab, type, deferredQuery]);

    // Ages move by the minute: rows re-render when it changes, not on every render of the screen.
    const minute = Math.floor(now / 60_000) * 60_000;

    // The memory being edited, by name ("" is the new-memory form, always an editor).
    const [editing, setEditing] = useState<string | null>(initialEditing ? (selectedName ?? null) : null);
    // Whether the open editor has unsaved edits (it reports them), and a navigation waiting on the
    // "Discard changes?" answer.
    const dirty = useRef(false);
    const [pendingLeave, setPendingLeave] = useState<{ run: () => void } | null>(null);
    const reportDirty = useCallback((value: boolean): void => {
        dirty.current = value;
    }, []);
    const guard = useCallback((run: () => void): void => {
        if (dirty.current) setPendingLeave({ run });
        else run();
    }, []);

    // The open memory. A name no longer in the list (deleted elsewhere) shows the list, not a stale
    // record, unless its editor is open: then the editor stays, with its last record, and says so.
    const lastSeen = useRef(new Map<string, Memory>());
    const found =
        selectedName && memories !== undefined ? memories.find((memory) => memory.name === selectedName) : undefined;
    if (found) lastSeen.current.set(found.name, found);
    // An editor left with unsaved edits (by the history arrows, say) opens again with them.
    const keptDraft = found !== undefined && hasMemoryDraft(found, writer);
    const editingSelected =
        selectedName !== undefined && (selectedName === "" || editing === selectedName || keptDraft);
    useEffect(() => {
        if (keptDraft && selectedName && editing !== selectedName) setEditing(selectedName);
    }, [keptDraft, selectedName, editing]);
    const kept = selectedName && editingSelected ? lastSeen.current.get(selectedName) : undefined;
    const selected =
        selectedName === undefined || memories === undefined ? undefined : selectedName === "" ? null : (found ?? kept);
    const gone = selected != null && found === undefined;
    const hasDetail = boxTab ? boxDetail : selected !== undefined;

    // Stable row handler: a row tap away from an editor with unsaved edits asks first.
    const latest = useRef({ onOpen, selectedName });
    latest.current = { onOpen, selectedName };
    const openRow = useCallback(
        (name: string): void => {
            if (name === latest.current.selectedName) return;
            guard(() => latest.current.onOpen(name));
        },
        [guard],
    );

    return (
        <div {...lookAttribute("new")} className="mn_MemoriesHost">
            <div
                ref={screen}
                className="mn_Memories"
                data-has-detail={hasDetail ? "true" : undefined}
                data-box-detail={boxTab && boxDetail ? "" : undefined}
                style={{ "--mn-mem-list-width": `${listWidth}px` } as React.CSSProperties}
            >
                <section className="mn_MemList" aria-label="Memories">
                    <header className="mn_MemHeader">
                        <h1 className="mn_MemHeader_title">Memories</h1>
                        {!boxTab && memories !== undefined && <span className="mn_MemHeader_count">{list.length}</span>}
                        {/* Back and Forward in the installed window, after the count (SH-8): the new
                            frame has no tracker bar above Memories. A phone's, or a stacked open
                            memory's, own bar takes them instead. */}
                        <ShellHistoryArrows at="tracker" />
                        {!boxTab && (
                            <button
                                type="button"
                                className="mn_MemButton mn_MemButton_primary mn_MemNew"
                                onClick={() => guard(onNew)}
                            >
                                <PlusIcon />
                                New memory
                            </button>
                        )}
                        <span className="mn_MemBarCapsule mn_Glass mn_Glass_capsule mn_Glass_header">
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
                            {!boxTab && (
                                <button
                                    type="button"
                                    className="mn_MemBarCapsule_button"
                                    aria-label="New memory"
                                    onClick={() => guard(onNew)}
                                >
                                    <PlusIcon />
                                </button>
                            )}
                        </span>
                        {/* On a phone, at this header's end (the open memory's bar has them instead). */}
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
                                aria-selected={!boxTab && tab === id}
                                data-tab={id}
                                className={`mn_MemTab${!boxTab && tab === id ? " mn_MemTab_selected" : ""}`}
                                onClick={() => {
                                    setBoxTab(false);
                                    setBoxDetail(false);
                                    setTab(id);
                                }}
                            >
                                {SCOPE_TABS.find((entry) => entry.id === id)!.label}
                                <span className="mn_MemTab_count">{counts[id]}</span>
                            </button>
                        ))}
                        {boxNotes && (
                            <button
                                type="button"
                                role="tab"
                                aria-selected={boxTab}
                                ref={boxTabButton}
                                className={`mn_MemTab${boxTab ? " mn_MemTab_selected" : ""}`}
                                onClick={() => {
                                    if (boxTab) return;
                                    guard(() => {
                                        if (selectedName !== undefined) onClose();
                                        setEditing(null);
                                        setBoxCount(undefined);
                                        setBoxTab(true);
                                    });
                                }}
                            >
                                Box notes
                                {boxTab && boxCount !== undefined && (
                                    <span className="mn_MemTab_count">{boxCount}</span>
                                )}
                            </button>
                        )}
                    </div>
                    {boxTab && boxNotes ? (
                        <Suspense fallback={<ScreenEmpty icon="memories">Loading box notes…</ScreenEmpty>}>
                            <BoxNotes
                                source={boxNotes}
                                active={visible}
                                query={deferredQuery}
                                now={minute}
                                detail={detailHost}
                                onDetail={setBoxDetail}
                                onCount={setBoxCount}
                                renderBack={(close) => (
                                    <TrackerHeadStacked.Provider value={stacked}>
                                        <BackBar title="Box note" backLabel="Back to Memories" onBack={close} />
                                    </TrackerHeadStacked.Provider>
                                )}
                            />
                        </Suspense>
                    ) : (
                        <>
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
                                                <button
                                                    type="button"
                                                    className="mn_MemLink mj_RetryButton"
                                                    onClick={notice.retry}
                                                >
                                                    Retry
                                                </button>
                                            </>
                                        )}
                                    </p>
                                ))}
                                {listStatus ? (
                                    <ScreenEmpty
                                        icon="memories"
                                        action={
                                            listStatus.retry && (
                                                <button type="button" className="mn_MemLink" onClick={listStatus.retry}>
                                                    Retry
                                                </button>
                                            )
                                        }
                                    >
                                        {listStatus.title}
                                    </ScreenEmpty>
                                ) : list.length === 0 ? (
                                    <ScreenEmpty icon="memories">No memories yet</ScreenEmpty>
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
                                                {section.memories.map((memory) => (
                                                    <MemoryRow
                                                        key={memory.id}
                                                        memory={memory}
                                                        selected={memory.name === selectedName}
                                                        minute={minute}
                                                        onOpen={openRow}
                                                    />
                                                ))}
                                            </ul>
                                        </section>
                                    ))
                                )}
                            </div>
                        </>
                    )}
                </section>
                <div
                    className="mn_MemDivider"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize the list"
                    aria-valuemin={LIST_MIN}
                    aria-valuemax={Number.isFinite(maxWidth) ? Math.max(LIST_MIN, maxWidth) : undefined}
                    aria-valuenow={listWidth}
                    tabIndex={0}
                    onKeyDown={(event) => {
                        const step = event.key === "ArrowLeft" ? -16 : event.key === "ArrowRight" ? 16 : 0;
                        if (!step) return;
                        event.preventDefault();
                        split.resize(listWidth + step);
                    }}
                    {...split.handle}
                />
                <section
                    ref={boxTab ? setDetailHost : undefined}
                    className="mn_MemDetail"
                    aria-label={boxTab ? "Box note" : "Memory"}
                >
                    {boxTab ? (
                        !boxDetail && <ScreenEmpty icon="memories">Select a box note</ScreenEmpty>
                    ) : selected === undefined ? (
                        <ScreenEmpty icon="memories">Select a memory</ScreenEmpty>
                    ) : (
                        <RichTextContext.Provider value>
                            <TrackerHeadStacked.Provider value={stacked}>
                                <MemoryPane
                                    key={selectedName}
                                    memory={selected}
                                    gone={gone}
                                    now={now}
                                    writer={writer}
                                    suggestions={suggestions}
                                    editing={editingSelected}
                                    onEdit={() => setEditing(selectedName ?? null)}
                                    onEditDone={() => setEditing(null)}
                                    onCancelEdit={() => guard(() => (selected === null ? onClose() : setEditing(null)))}
                                    onClose={() => guard(onClose)}
                                    onCreated={onCreated}
                                    leaving={pendingLeave !== null}
                                    onLeave={() => {
                                        const pending = pendingLeave;
                                        setPendingLeave(null);
                                        dirty.current = false;
                                        pending?.run();
                                    }}
                                    onStay={() => setPendingLeave(null)}
                                    onDirty={reportDirty}
                                />
                            </TrackerHeadStacked.Provider>
                        </RichTextContext.Provider>
                    )}
                </section>
            </div>
        </div>
    );
}

const MemoryRow = React.memo(
    function MemoryRow({
        memory,
        selected,
        minute,
        onOpen,
    }: {
        memory: Memory;
        selected: boolean;
        minute: number;
        onOpen: (name: string) => void;
    }): React.ReactElement {
        const row = toRow(memory, minute);
        return (
            <li>
                <button
                    type="button"
                    className={`mn_MemRow${selected ? " mn_MemRow_selected" : ""}`}
                    data-name={memory.name}
                    aria-current={selected ? "true" : undefined}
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
    },
    // A row changes with its memory's version, its selection and the minute its age is read in.
    (a, b) =>
        a.memory.id === b.memory.id &&
        a.memory.updated_at === b.memory.updated_at &&
        a.selected === b.selected &&
        a.minute === b.minute &&
        a.onOpen === b.onOpen,
);

/** The open memory: its view with Edit and Delete, or the editor (always, for a new memory). */
function MemoryPane({
    memory,
    gone,
    now,
    writer,
    suggestions,
    editing,
    onEdit,
    onEditDone,
    onCancelEdit,
    onClose,
    onCreated,
    leaving,
    onLeave,
    onStay,
    onDirty,
}: {
    memory: Memory | null;
    gone: boolean;
    now: number;
    writer: MemoryWriter;
    suggestions: ScopeSuggestions;
    editing: boolean;
    onEdit: () => void;
    onEditDone: () => void;
    onCancelEdit: () => void;
    onClose: () => void;
    onCreated: (name: string) => void;
    leaving: boolean;
    onLeave: () => void;
    onStay: () => void;
    onDirty: (dirty: boolean) => void;
}): React.ReactElement {
    if (memory === null || editing) {
        return (
            <MemoryEditor
                memory={memory}
                gone={gone}
                writer={writer}
                suggestions={suggestions}
                onCancel={onCancelEdit}
                onSaved={(name) => (memory === null ? onCreated(name) : onEditDone())}
                leaving={leaving}
                onLeave={onLeave}
                onStay={onStay}
                onDirty={onDirty}
            />
        );
    }
    return <MemoryView memory={memory} now={now} writer={writer} onClose={onClose} onEdit={onEdit} />;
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
            <DetailBack
                className="mn_MemBar_back mn_Glass mn_Glass_capsule mn_Glass_header"
                aria-label={backLabel}
                onClick={onBack}
            >
                <ChevronLeftIcon />
            </DetailBack>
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
                <span className="mn_MemBarCapsule mn_MemBar_actions mn_Glass mn_Glass_capsule mn_Glass_header">
                    <button type="button" className="mn_MemBarCapsule_button" aria-label="Edit" onClick={onEdit}>
                        <ComposeIcon />
                    </button>
                    <button
                        type="button"
                        className="mn_MemBarCapsule_button"
                        aria-label="Delete"
                        aria-disabled={busy || undefined}
                        onClick={() => setConfirming(!busy || confirming)}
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
                            aria-disabled={busy || undefined}
                            onClick={() => setConfirming(!busy || confirming)}
                        >
                            Delete
                        </button>
                    </span>
                </div>
                {confirming && (
                    <Sheet
                        confirmation
                        busy={busy}
                        title="Delete this memory?"
                        onClose={() => setConfirming(false)}
                        footer={
                            <>
                                <PillButton variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
                                    Cancel
                                </PillButton>
                                <PillButton
                                    className="mn_PillButton_danger"
                                    disabled={busy}
                                    onClick={() => void remove()}
                                >
                                    {busy ? "Deleting…" : "Delete"}
                                </PillButton>
                            </>
                        }
                    >
                        <p className="mn_SheetText">“{memory.description}” will stop being loaded into new sessions.</p>
                    </Sheet>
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
    gone,
    writer,
    suggestions,
    onCancel,
    onSaved,
    leaving,
    onLeave,
    onStay,
    onDirty,
}: {
    memory: Memory | null;
    gone: boolean;
    writer: MemoryWriter;
    suggestions: ScopeSuggestions;
    onCancel: () => void;
    onSaved: (name: string) => void;
    /** A navigation away waits on "Discard changes?". */
    leaving: boolean;
    onLeave: () => void;
    onStay: () => void;
    onDirty: (dirty: boolean) => void;
}): React.ReactElement {
    const draft = useMemoryDraft(memory, writer, { gone });
    const [notesMode, setNotesMode] = useState<"edit" | "preview">("edit");
    const id = useId();
    const isNew = memory === null;
    const { busy, places, typing, typedPart } = draft;
    // While a save is in flight the fields stay focusable (read-only, aria-disabled), so focus is
    // never dropped; the handlers below ignore input until it lands.
    const lock = { readOnly: busy, "aria-disabled": busy || undefined };
    const unlessBusy =
        (run: () => void): (() => void) =>
        () => {
            if (!busy) run();
        };

    useEffect(() => {
        onDirty(draft.dirty);
    }, [draft.dirty, onDirty]);
    useEffect(() => () => onDirty(false), [onDirty]);

    // A failed save moves focus to what failed (the error, or the conflict's choices), which may be
    // below the fold.
    const [attempt, setAttempt] = useState(0);
    const errorRef = useRef<HTMLParagraphElement>(null);
    const conflictRef = useRef<HTMLDivElement>(null);
    const leaveRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (attempt === 0) return;
        (draft.conflict ? conflictRef.current : errorRef.current)?.focus();
        // Only on a new failed attempt: not when the conflict flag alone changes.
    }, [attempt]);
    useEffect(() => {
        if (leaving) leaveRef.current?.focus();
    }, [leaving]);

    // An input method's Enter confirms a candidate; it must not save the form.
    const composing = useRef(false);

    const save = async (overwrite = false): Promise<void> => {
        if (busy) return;
        const ok = await (overwrite ? draft.overwrite() : draft.save());
        if (ok) onSaved(draft.name);
        else setAttempt((n) => n + 1);
    };

    return (
        <form
            className="mn_MemEditor"
            aria-label={isNew ? "New memory" : `Edit ${memory.name}`}
            aria-busy={busy || undefined}
            onCompositionStart={() => {
                composing.current = true;
            }}
            onCompositionEnd={() => {
                composing.current = false;
            }}
            onKeyDown={(event) => {
                // Enter while composing never reaches the form's implicit submission.
                if (event.key === "Enter" && (event.nativeEvent.isComposing || event.keyCode === 229)) {
                    event.preventDefault();
                }
            }}
            onSubmit={(event) => {
                event.preventDefault();
                if (composing.current) return;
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

                {leaving && (
                    <div
                        ref={leaveRef}
                        className="mn_MemConfirm"
                        role="alertdialog"
                        aria-label="Discard changes?"
                        tabIndex={-1}
                    >
                        <p className="mn_MemConfirm_text">Discard changes? Your edits are not saved.</p>
                        <div className="mn_MemConfirm_actions">
                            <button type="button" className="mn_MemButton" data-action="keep-editing" onClick={onStay}>
                                Keep editing
                            </button>
                            <button
                                type="button"
                                className="mn_MemButton mn_MemButton_dangerFill"
                                data-action="discard"
                                onClick={() => {
                                    draft.discard();
                                    onLeave();
                                }}
                            >
                                Discard
                            </button>
                        </div>
                    </div>
                )}
                {draft.restored && (
                    <p className="mn_MemNotice mn_MemNotice_inline" role="status" data-notice="restored">
                        {RESTORED_DRAFT}{" "}
                        <button type="button" className="mn_MemLink" onClick={draft.discardRestored}>
                            Discard them
                        </button>
                    </p>
                )}
                {draft.gone && (
                    <p className="mn_MemNotice mn_MemNotice_inline" role="status" data-notice="gone">
                        {DELETED_ELSEWHERE}
                    </p>
                )}
                {draft.conflict && (
                    <div ref={conflictRef} className="mn_MemConfirm" role="alert" data-notice="conflict" tabIndex={-1}>
                        <p className="mn_MemConfirm_text">
                            {CHANGED_SINCE_OPENED} Reload to see the new version (your edits are dropped), or overwrite
                            it with yours.
                        </p>
                        <div className="mn_MemConfirm_actions">
                            <button
                                type="button"
                                className="mn_MemButton"
                                data-action="reload"
                                aria-disabled={busy || undefined}
                                onClick={unlessBusy(draft.reload)}
                            >
                                Reload
                            </button>
                            <button
                                type="button"
                                className="mn_MemButton mn_MemButton_primary"
                                data-action="overwrite"
                                aria-disabled={busy || undefined}
                                onClick={() => void save(true)}
                            >
                                Overwrite
                            </button>
                        </div>
                    </div>
                )}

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
                            {...lock}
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
                                aria-disabled={busy || undefined}
                                onClick={unlessBusy(() => draft.setType(option))}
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
                                aria-disabled={busy || undefined}
                                onClick={unlessBusy(() => draft.setSomeSessions(some))}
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
                                                aria-disabled={busy || undefined}
                                                onClick={unlessBusy(() => draft.removePlace(place))}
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
                                        {...lock}
                                        autoFocus
                                        autoCapitalize="none"
                                        autoCorrect="off"
                                        spellCheck={false}
                                        onChange={(event) => draft.setTypedName(event.target.value)}
                                        onKeyDown={(event) => {
                                            // Enter adds the place, unless an input method is composing.
                                            if (event.key === "Enter") {
                                                event.preventDefault();
                                                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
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
                                        disabled={!typedPart || scopeContains(places, typedPart)}
                                        aria-disabled={busy || undefined}
                                        onClick={unlessBusy(draft.addTyped)}
                                    >
                                        Add
                                    </button>
                                    <button
                                        type="button"
                                        className="mn_MemButton mn_MemButton_quiet"
                                        aria-disabled={busy || undefined}
                                        onClick={unlessBusy(() => draft.setTyping(null))}
                                    >
                                        Cancel
                                    </button>
                                </div>
                            ) : (
                                <select
                                    className="mn_MemInput mn_MemAddPlace"
                                    aria-label="Add a place"
                                    value=""
                                    aria-disabled={busy || undefined}
                                    onChange={(event) => {
                                        if (!busy) draft.pick(event.target.value);
                                    }}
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
                        {...lock}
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
                            {...lock}
                            onChange={(event) => draft.setBody(event.target.value)}
                        />
                    ) : (
                        <div className="mn_MemView_body mn_MemPreview" role="region" aria-label="Notes preview">
                            {draft.body.trim() ? (
                                <MarkdownBody text={draft.body} label="memory-notes" />
                            ) : (
                                <ScreenEmpty icon="memories">Nothing to preview yet.</ScreenEmpty>
                            )}
                        </div>
                    )}
                </div>

                {draft.error && (
                    <p ref={errorRef} className="mn_MemError" role="alert" tabIndex={-1}>
                        {draft.error}
                    </p>
                )}
                <div className="mn_MemEditor_actions">
                    <button
                        type="submit"
                        className="mn_MemButton mn_MemButton_primary mn_MemSave"
                        aria-disabled={busy || undefined}
                    >
                        {busy ? "Saving…" : "Save"}
                    </button>
                    <button
                        type="button"
                        className="mn_MemButton mn_MemButton_quiet"
                        aria-disabled={busy || undefined}
                        onClick={unlessBusy(onCancel)}
                    >
                        Cancel
                    </button>
                </div>
            </div>
        </form>
    );
}
