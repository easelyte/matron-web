/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Coordinator's sheets and the pin dialogs in the new look (look.shell = new): the
 * Coordinator chooser, the Routines sheet with its editor, and the sidebar-pin dialogs (Pin to
 * sidebar / Edit pin, Move pin). Same props, client calls, validation and errors as the current
 * sheets (CoordinatorSheets.tsx, PinDialogs.tsx); restyled after the design's sheets: a sunken
 * head with the title and a close where shown, hairline rows, outline pills, switches, and a bottom
 * sheet on phone widths. This module and its styles load only when the new look is on.
 */

import React, { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { DeviceSheet } from "../../DevicesSettings";
import { GoToNumberDialog } from "../../GoToNumberDialog";
import "../legacy-palette.pcss";
import "./pin-sheets.pcss";
import type { MatronJournalClient } from "../../client";
import {
    AlarmIcon,
    CheckIcon,
    CloseIcon,
    ComposeIcon,
    PlusCircleIcon,
    RefreshIcon,
    WarningTriangleIcon,
} from "../../icons";
import { lookAttribute } from "../../look";
import { type PinDialogTarget, useConversationChooser } from "../../PinDialogs";
import { useSheetLifecycle } from "../../sheet-parts";
import { clampPinLabel, PIN_LABEL_MAX, pinGlyph, pinLabelFromTitle } from "../../pins";
import { CRON_LABELS, draftTrigger, type EditorDraft, editorRoutineDraft, initialDraft } from "../../routine-draft";
import {
    type AllowanceTier,
    AllowanceTierRules,
    DEFAULT_ALLOWANCE_TIERS,
    normalizeRoutinePrompt,
    type Routine,
    ROUTINE_TRIGGER_KINDS,
    routineLastFireFailed,
    routineOutcomeWords,
    RoutineRules,
    ROUTINES_CAPTION,
    ROUTINES_UNSUPPORTED,
    routineSchedulePreview,
    routineStatusLines,
    routineWhenWords,
    type RoutineTriggerKind,
    triggerThresholdLabel,
    triggerThresholdRange,
    triggerWords,
} from "../../routines";
import { displayTitle } from "../../SessionTag";
import { type ClientState, type Conversation, conversationTitle } from "../../types";
import { useFocusTrap } from "../../use-focus-trap";
import type { Feedback } from "../../feedback";
import { FeedbackToast, PillButton, SearchCapsule } from "../primitives/primitives";
import { CoordinatorAvatar } from "../../CoordinatorAvatar";
import { CoordinatorIcon } from "../shell/rail-icons";
import { isSingleEmoji, PIN_EMOJI_GROUPS } from "./pin-emoji";
import "./coordinator-sheets.pcss";

// ── Frame ─────────────────────────────────────────────────────────────────────────────────────

/**
 * The sheet's frame, on <body>: the scrim (the width container the phone layout reads, and the
 * focus trap's root) and the dialog with its head. `children` lay out the body and the foot.
 * Escape is the caller's (useSheetLifecycle), as in the current sheets.
 */
function Frame({
    title,
    testId,
    sheetRef,
    tools,
    showClose = true,
    onClose,
    children,
}: {
    title: string;
    testId?: string;
    sheetRef?: React.RefObject<HTMLDivElement | null>;
    /** Head controls before the close button (Refresh, New routine). */
    tools?: React.ReactNode;
    /** The routine editor has none: its Cancel and Escape step back to the list. */
    showClose?: boolean;
    onClose: () => void;
    children: React.ReactNode;
}): React.ReactElement {
    const scrimRef = useRef<HTMLDivElement>(null);
    const titleId = useId();
    useFocusTrap(scrimRef);
    return createPortal(
        <div
            {...lookAttribute("new")}
            ref={scrimRef}
            className="mn_CsScrim"
            onClick={(event) => {
                if (!(event.target as HTMLElement).closest(".mn_Cs")) onClose();
            }}
        >
            <div className="mn_CsPlace">
                <div
                    ref={sheetRef}
                    tabIndex={-1}
                    className="mn_Cs"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby={titleId}
                    data-testid={testId}
                >
                    <header className="mn_Cs_head">
                        <h2 className="mn_Cs_title" id={titleId}>
                            {title}
                        </h2>
                        {tools}
                        {showClose && (
                            <button type="button" className="mn_Cs_round" aria-label="Close" onClick={onClose}>
                                <CloseIcon />
                            </button>
                        )}
                    </header>
                    {children}
                </div>
            </div>
        </div>,
        document.body,
    );
}

/** On a view change (list ↔ editor) that took the focused control away, the sheet takes focus. */
function useRefocus(sheetRef: React.RefObject<HTMLElement | null>, view: string): void {
    useEffect(() => {
        const sheet = sheetRef.current;
        if (sheet && !sheet.contains(document.activeElement)) sheet.focus();
    }, [sheetRef, view]);
}

function Switch({
    checked,
    label,
    title,
    disabled,
    onChange,
}: {
    checked: boolean;
    label: string;
    title?: string;
    disabled?: boolean;
    onChange: (checked: boolean) => void;
}): React.ReactElement {
    return (
        <button
            type="button"
            role="switch"
            className="mn_Cs_switch"
            aria-checked={checked}
            aria-label={label}
            title={title}
            disabled={disabled}
            onClick={() => onChange(!checked)}
        >
            <span className="mn_Cs_knob" aria-hidden="true" />
        </button>
    );
}

function ErrorLine({ children }: { children?: React.ReactNode }): React.ReactElement | null {
    if (!children) return null;
    return (
        <p className="mn_Cs_error" role="alert">
            {children}
        </p>
    );
}

/** The search capsule and, across two or more boxes, the box chips above a conversation list. */
function ChooserFilter({
    inputId,
    placeholder,
    chooser,
}: {
    inputId: string;
    placeholder: string;
    chooser: ReturnType<typeof useConversationChooser>;
}): React.ReactElement {
    const { query, setQuery, setBox, view } = chooser;
    return (
        <div className="mn_Cs_filter">
            <SearchCapsule
                id={inputId}
                value={query}
                onChange={setQuery}
                placeholder={placeholder}
                label="Conversation"
                autoFocus
                autoComplete="off"
            />
            {view.boxes.length > 0 && (
                <div className="mn_Cs_chips" role="group" aria-label="Filter by box">
                    <button
                        type="button"
                        className="mn_Cs_chip"
                        aria-pressed={view.box === null}
                        onClick={() => setBox(null)}
                    >
                        All
                    </button>
                    {view.boxes.map((option) => (
                        <button
                            key={option.name}
                            type="button"
                            className="mn_Cs_chip"
                            aria-pressed={view.box === option.name}
                            onClick={() => setBox(view.box === option.name ? null : option.name)}
                        >
                            {option.name} <span className="mn_Cs_chipCount">{option.count}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

// ── Chooser ───────────────────────────────────────────────────────────────────────────────────

export function CoordinatorChooserSheetNew({
    client,
    state,
    initialError,
    onClose,
    onNewChat,
}: {
    client: MatronJournalClient;
    state: ClientState;
    initialError?: string;
    onClose: () => void;
    onNewChat: () => void;
}): React.ReactElement {
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | undefined>(initialError);
    const mountedRef = useSheetLifecycle(onClose);
    const current = state.coordinatorConvoId ?? null;
    const eligible = state.conversations.filter(
        (conversation: Conversation) => !conversation.parent_convo_id && !state.archivedIds.has(conversation.id),
    );
    const chooser = useConversationChooser(eligible, state.agents);
    const { view } = chooser;

    const pick = async (convoId: string): Promise<void> => {
        if (saving) return;
        setSaving(true);
        setError(undefined);
        const failure = await client.setCoordinator(convoId);
        if (!mountedRef.current) return;
        setSaving(false);
        if (failure) setError(failure);
        else onClose();
    };

    return (
        <Frame title="Coordinator" testId="coordinator-chooser" showClose={false} onClose={onClose}>
            <div
                className="mn_Cs_body mn_Cs_chooser"
                onKeyDownCapture={(event) => {
                    if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        onClose();
                    }
                }}
            >
                {!current && (
                    <>
                        <div className="mn_Cs_chooserIcon">
                            <CoordinatorAvatar client={client} fallback={CoordinatorIcon} />
                        </div>
                        <h3>No Coordinator yet</h3>
                    </>
                )}
                <p className="mn_Cs_lead">
                    Pick the conversation that hands out your work as missions. The journal sends it your routines.
                </p>
                <ChooserFilter
                    inputId="mn-coordinator-chooser-search"
                    placeholder="Search conversations"
                    chooser={chooser}
                />
                <div role="list" aria-label="Conversations" className="mn_Cs_list">
                    <button
                        type="button"
                        role="listitem"
                        className="mn_Cs_row mn_Cs_rowButton mn_Cs_new"
                        disabled={saving}
                        onClick={onNewChat}
                    >
                        <ComposeIcon aria-hidden="true" className="mn_Cs_lead_icon" />
                        <span className="mn_Cs_rowTitle">New coordinator chat…</span>
                    </button>
                    {view.conversations.map((conversation) => (
                        <button
                            key={conversation.id}
                            type="button"
                            role="listitem"
                            className="mn_Cs_row mn_Cs_rowButton"
                            data-convo={conversation.id}
                            aria-current={conversation.id === current ? "true" : undefined}
                            disabled={saving}
                            onClick={() => void pick(conversation.id)}
                        >
                            <span className="mn_Cs_rowTitle">
                                {conversation.id === current ? "Coordinator" : displayTitle(conversation)}
                            </span>
                            {conversation.id === current && (
                                <span className="mn_Cs_trail">
                                    <span className="mn_Cs_tag">Current Coordinator</span>
                                    <CheckIcon className="mn_Cs_check" aria-hidden="true" />
                                </span>
                            )}
                        </button>
                    ))}
                </div>
                {view.conversations.length === 0 && <p className="mn_Cs_note">No conversations match.</p>}
            </div>
            <footer className="mn_Cs_foot">
                <ErrorLine>{error}</ErrorLine>
                <PillButton variant="outline" className="mn_Cs_pill" onClick={onClose}>
                    Cancel
                </PillButton>
            </footer>
        </Frame>
    );
}

// ── Routines ──────────────────────────────────────────────────────────────────────────────────

type EditorTarget = { kind: "new" } | { kind: "existing"; id: string };

export function RoutinesSheetNew({
    client,
    onClose,
}: {
    client: MatronJournalClient;
    onClose: () => void;
}): React.ReactElement {
    const routines = useSyncExternalStore(client.subscribe, () => client.getSnapshot().routines);
    const [editing, setEditing] = useState<EditorTarget | null>(null);
    const [message, setMessage] = useState<Feedback>();
    const [now, setNow] = useState(() => Date.now());
    const [returnTo, setReturnTo] = useState<string>();
    const sheetRef = useRef<HTMLDivElement>(null);
    // Escape steps back out of the editor before it closes the sheet.
    useSheetLifecycle(() => (editing ? setEditing(null) : onClose()));
    useRefocus(sheetRef, editing ? `edit:${editing.kind === "new" ? "" : editing.id}` : "list");
    useEffect(() => {
        if (editing || !returnTo) return;
        const rows = sheetRef.current?.querySelectorAll<HTMLElement>("[data-routine-id]") ?? [];
        [...rows]
            .find((row) => row.dataset.routineId === returnTo)
            ?.querySelector<HTMLElement>(".mn_CsRoutine_main")
            ?.focus();
        setReturnTo(undefined);
    }, [editing, returnTo]);

    useEffect(() => client.watchRoutines(), [client]);
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 60_000);
        return () => window.clearInterval(timer);
    }, []);

    const list = routines?.list;
    const supported = routines?.unsupported !== true;
    const busy = routines?.busyIds ?? new Set<string>();

    const setEnabled = async (routine: Routine, enabled: boolean): Promise<void> => {
        setMessage(undefined);
        const failure = await client.setRoutineEnabled(routine.id, enabled);
        if (failure) setMessage({ message: failure, failed: true });
    };
    const run = async (routine: Routine): Promise<void> => {
        setMessage(undefined);
        const failure = await client.runRoutine(routine.id);
        setMessage({ message: failure ?? `Sent “${routine.title}” to the Coordinator.`, failed: Boolean(failure) });
    };

    const tools = editing ? null : (
        <>
            {routines?.loading && list && (
                <span className="mn_Cs_refreshing" role="status">
                    Refreshing…
                </span>
            )}
            <button
                type="button"
                className="mn_Cs_round"
                aria-label="Refresh"
                title="Refresh"
                onClick={() => void client.loadRoutines()}
            >
                <RefreshIcon />
            </button>
            {supported && (
                <PillButton
                    variant="outline"
                    className="mn_Cs_pill mn_Cs_headPill"
                    aria-label="New routine"
                    data-action="new-routine"
                    onClick={() => {
                        setMessage(undefined);
                        setEditing({ kind: "new" });
                    }}
                >
                    <PlusCircleIcon aria-hidden="true" />
                    <span className="mn_Cs_headPillText">New routine</span>
                </PillButton>
            )}
        </>
    );

    let content: React.ReactNode;
    if (editing) {
        const routine = editing.kind === "existing" ? list?.find((row) => row.id === editing.id) : undefined;
        content =
            editing.kind === "existing" && !routine ? (
                <>
                    <div className="mn_Cs_body">
                        <p className="mn_Cs_note">Routine not found. It may have been deleted on another device.</p>
                    </div>
                    <footer className="mn_Cs_foot">
                        <PillButton variant="outline" className="mn_Cs_pill" onClick={() => setEditing(null)}>
                            Back
                        </PillButton>
                    </footer>
                </>
            ) : (
                <RoutineEditorNew
                    key={routine?.id ?? "new"}
                    client={client}
                    routine={routine}
                    onDone={() => setEditing(null)}
                />
            );
    } else {
        let body: React.ReactNode;
        if (!supported) {
            body = <p className="mn_Cs_note">{ROUTINES_UNSUPPORTED}</p>;
        } else if (list) {
            body = (
                <>
                    {list.length === 0 && (
                        <p className="mn_Cs_note">No routines yet. Add one, or ask your Coordinator to.</p>
                    )}
                    <ul className="mn_Cs_list mn_CsRoutines" aria-label="Routines">
                        {list.map((routine) => (
                            <RoutineRowNew
                                key={routine.id}
                                routine={routine}
                                busy={busy.has(routine.id)}
                                now={now}
                                onEdit={() => {
                                    setMessage(undefined);
                                    setReturnTo(routine.id);
                                    setEditing({ kind: "existing", id: routine.id });
                                }}
                                onSetEnabled={(enabled) => void setEnabled(routine, enabled)}
                                onRun={() => void run(routine)}
                            />
                        ))}
                    </ul>
                    <p className="mn_Cs_caption">{ROUTINES_CAPTION}</p>
                    {routines?.error && <p className="mn_Cs_note">Couldn&apos;t refresh: {routines.error}</p>}
                </>
            );
        } else if (routines?.error) {
            body = (
                <div className="mn_Cs_note mn_Cs_noteStack">
                    <p className="mn_Cs_errorText" role="alert">
                        Couldn&apos;t load routines: {routines.error}
                    </p>
                    <PillButton variant="outline" className="mn_Cs_pill" onClick={() => void client.loadRoutines()}>
                        Try again
                    </PillButton>
                </div>
            );
        } else {
            body = (
                <p className="mn_Cs_note" role="status">
                    <span className="mj_Spinner" aria-hidden="true" /> Loading routines…
                </p>
            );
        }
        content = (
            <>
                <div className="mn_Cs_body">{body}</div>
                <footer className="mn_Cs_foot">
                    {message && <FeedbackToast feedback={message} onExpire={() => setMessage(undefined)} />}
                    <PillButton variant="filled" className="mn_Cs_pill" onClick={onClose}>
                        Done
                    </PillButton>
                </footer>
            </>
        );
    }

    return (
        <Frame
            title={editing ? (editing.kind === "new" ? "New routine" : "Edit routine") : "Routines"}
            testId="routines-sheet"
            sheetRef={sheetRef}
            tools={tools}
            showClose={!editing}
            onClose={onClose}
        >
            {content}
        </Frame>
    );
}

function RoutineRowNew({
    routine,
    busy,
    now,
    onEdit,
    onSetEnabled,
    onRun,
}: {
    routine: Routine;
    busy: boolean;
    now: number;
    onEdit: () => void;
    onSetEnabled: (enabled: boolean) => void;
    onRun: () => void;
}): React.ReactElement {
    const failed = routineLastFireFailed(routine.last_outcome);
    const outcome = routineOutcomeWords(routine.last_outcome);
    return (
        <li
            className="mn_Cs_row mn_CsRoutine"
            data-routine={routine.name}
            data-routine-id={routine.id}
            data-paused={!routine.enabled || undefined}
        >
            <button type="button" className="mn_CsRoutine_main" onClick={onEdit} title={`Edit ${routine.title}`}>
                <span className="mn_Cs_rowTitle">
                    {routine.title}
                    {!routine.enabled && <span className="mn_Cs_tag mn_CsRoutine_paused">Paused</span>}
                </span>
                <span className="mn_Cs_mono mn_Cs_meta">{routine.name}</span>
                <span className="mn_Cs_meta mn_CsRoutine_when">
                    {routine.trigger ? <WarningTriangleIcon aria-hidden="true" /> : <AlarmIcon aria-hidden="true" />}
                    {routineWhenWords(routine)}
                </span>
                {routineStatusLines(routine, now).map((line) => (
                    <span key={line} className="mn_Cs_meta">
                        {line}
                    </span>
                ))}
                {failed && outcome && <span className="mn_Cs_meta mn_CsRoutine_failed">{outcome}</span>}
            </button>
            <span className="mn_CsRoutine_actions">
                <PillButton variant="outline" className="mn_Cs_pill" disabled={busy} onClick={onRun}>
                    Run now
                </PillButton>
                <Switch
                    checked={routine.enabled}
                    label={`${routine.title}: ${routine.enabled ? "active" : "paused"}`}
                    title={routine.enabled ? "Pause" : "Resume"}
                    disabled={busy}
                    onChange={onSetEnabled}
                />
            </span>
        </li>
    );
}

function TierEditorNew({
    tiers,
    onChange,
}: {
    tiers: AllowanceTier[];
    onChange: (tiers: AllowanceTier[]) => void;
}): React.ReactElement {
    const set = (index: number, change: Partial<AllowanceTier>): void =>
        onChange(tiers.map((tier, i) => (i === index ? { ...tier, ...change } : tier)));
    return (
        <div className="mn_CsEd_tiers">
            {tiers.map((tier, index) => (
                <div className="mn_CsEd_inline" key={index}>
                    <input
                        type="number"
                        className="mn_Cs_input mn_CsEd_num"
                        aria-label={`Tier ${index + 1} unused percent`}
                        min={1}
                        max={99}
                        step={5}
                        value={Number.isFinite(tier.unusedPct) ? tier.unusedPct : ""}
                        onChange={(event) => set(index, { unusedPct: event.target.valueAsNumber })}
                    />
                    <span>% unused with</span>
                    <input
                        type="number"
                        className="mn_Cs_input mn_CsEd_num"
                        aria-label={`Tier ${index + 1} hours left`}
                        min={1}
                        max={AllowanceTierRules.maxHours}
                        step={1}
                        value={Number.isFinite(tier.hoursLeft) ? tier.hoursLeft : ""}
                        onChange={(event) => set(index, { hoursLeft: event.target.valueAsNumber })}
                    />
                    <span>h left</span>
                    {tiers.length > 1 && (
                        <button
                            type="button"
                            className="mn_Cs_link mn_Cs_link_danger"
                            aria-label={`Remove tier ${index + 1}`}
                            onClick={() => onChange(tiers.filter((_, i) => i !== index))}
                        >
                            Remove
                        </button>
                    )}
                </div>
            ))}
            {tiers.length < AllowanceTierRules.maxTiers && (
                <button
                    type="button"
                    className="mn_Cs_link"
                    onClick={() => onChange([...tiers, { unusedPct: 25, hoursLeft: 2 }])}
                >
                    Add tier
                </button>
            )}
        </div>
    );
}

/** A labelled field block: the uppercase label, the control, then help lines. */
function Field({
    label,
    htmlFor,
    labelId,
    children,
}: {
    label: string;
    htmlFor?: string;
    labelId?: string;
    children: React.ReactNode;
}): React.ReactElement {
    return (
        <div className="mn_CsEd_field">
            {htmlFor ? (
                <label className="mn_CsEd_label" htmlFor={htmlFor}>
                    {label}
                </label>
            ) : (
                <span className="mn_CsEd_label" id={labelId}>
                    {label}
                </span>
            )}
            {children}
        </div>
    );
}

function RoutineEditorNew({
    client,
    routine,
    onDone,
}: {
    client: MatronJournalClient;
    routine: Routine | undefined;
    onDone: () => void;
}): React.ReactElement {
    const isNew = routine === undefined;
    const [draft, setDraft] = useState<EditorDraft>(() => initialDraft(routine));
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const [note, setNote] = useState<Feedback>();
    const [confirmingDelete, setConfirmingDelete] = useState(false);
    const update = (change: Partial<EditorDraft>): void => setDraft((current) => ({ ...current, ...change }));
    const schedule = draft.cron.map((field) => field.trim()).join(" ");
    const trigger = draftTrigger(draft);
    const range = triggerThresholdRange(draft.triggerKind);

    const save = async (): Promise<void> => {
        if (busy) return;
        setBusy(true);
        setNote(undefined);
        const failure = await client.saveRoutine(routine?.id, draft.name, editorRoutineDraft(draft, isNew));
        setBusy(false);
        if (failure) setError(failure);
        else onDone();
    };
    const run = async (): Promise<void> => {
        if (!routine || busy) return;
        setBusy(true);
        const failure = await client.runRoutine(routine.id);
        setBusy(false);
        setNote({ message: failure ?? "Sent to the Coordinator.", failed: Boolean(failure) });
    };
    const remove = async (): Promise<void> => {
        if (!routine || busy) return;
        setBusy(true);
        const failure = await client.deleteRoutine(routine.id);
        setBusy(false);
        setConfirmingDelete(false);
        if (failure) setError(failure);
        else onDone();
    };

    return (
        <form
            className="mn_CsEd"
            // The journal's rules run on save with a reason; the browser's own number checks would
            // silently block a threshold off the arrows' step.
            noValidate
            aria-label={routine ? `Edit ${routine.title}` : "New routine"}
            onSubmit={(event) => {
                event.preventDefault();
                void save();
            }}
        >
            <fieldset disabled={busy} className="mn_CsEd_set">
                <div className="mn_Cs_body mn_CsEd_body">
                    {routine && (
                        <div className="mn_CsEd_heading">
                            <h3 className="mn_CsEd_title">{routine.title}</h3>
                            <span className="mn_Cs_mono mn_Cs_meta">{routine.name}</span>
                        </div>
                    )}
                    {isNew && (
                        <Field label="Name" htmlFor="mj-routine-name">
                            <input
                                id="mj-routine-name"
                                type="text"
                                className="mn_Cs_input mn_Cs_mono"
                                value={draft.name}
                                placeholder="weekly-review"
                                autoComplete="off"
                                spellCheck={false}
                                autoFocus
                                onChange={(event) => update({ name: event.target.value })}
                            />
                            <p className="mn_CsEd_help">
                                Lowercase letters, digits and dashes. It can&apos;t be changed later.
                            </p>
                        </Field>
                    )}
                    <Field label="Title" htmlFor="mj-routine-title">
                        <input
                            id="mj-routine-title"
                            type="text"
                            className="mn_Cs_input"
                            value={draft.title}
                            placeholder="Weekly review"
                            onChange={(event) => update({ title: event.target.value })}
                        />
                    </Field>
                    <Field label="Prompt" htmlFor="mj-routine-prompt">
                        <textarea
                            id="mj-routine-prompt"
                            className="mn_Cs_input mn_Cs_textarea"
                            rows={4}
                            value={draft.prompt}
                            placeholder="What the Coordinator should do when this fires"
                            onChange={(event) => update({ prompt: event.target.value })}
                        />
                        <p className="mn_CsEd_help mn_CsEd_count">
                            {normalizeRoutinePrompt(draft.prompt).length}/{RoutineRules.promptMaxLength}
                        </p>
                    </Field>
                    {isNew && (
                        <Field label="Runs" labelId="mn-routine-mode">
                            <div className="mn_Cs_seg" role="group" aria-labelledby="mn-routine-mode">
                                {(["schedule", "trigger"] as const).map((mode) => (
                                    <button
                                        key={mode}
                                        type="button"
                                        className="mn_Cs_segItem"
                                        aria-pressed={draft.mode === mode}
                                        onClick={() => update({ mode })}
                                    >
                                        {mode === "schedule" ? "On a schedule" : "When something happens"}
                                    </button>
                                ))}
                            </div>
                            <p className="mn_CsEd_help">
                                A routine stays scheduled or triggered: this can&apos;t be changed later.
                            </p>
                        </Field>
                    )}
                    {draft.mode === "schedule" ? (
                        <>
                            <Field label="Schedule">
                                <div className="mn_CsEd_cron">
                                    {CRON_LABELS.map((label, index) => (
                                        <span key={label} className="mn_CsEd_cronField">
                                            <input
                                                type="text"
                                                aria-label={label}
                                                className="mn_Cs_input mn_Cs_mono"
                                                value={draft.cron[index]}
                                                spellCheck={false}
                                                onChange={(event) => {
                                                    const cron = [...draft.cron];
                                                    cron[index] = event.target.value;
                                                    update({ cron });
                                                }}
                                            />
                                            <span aria-hidden="true">{label}</span>
                                        </span>
                                    ))}
                                </div>
                                <p className="mn_CsEd_preview" data-testid="routine-schedule-preview">
                                    {routineSchedulePreview(schedule)}
                                </p>
                            </Field>
                            <Field label="Time zone" htmlFor="mj-routine-tz">
                                <input
                                    id="mj-routine-tz"
                                    type="text"
                                    className="mn_Cs_input"
                                    value={draft.tz}
                                    placeholder={RoutineRules.defaultZone}
                                    spellCheck={false}
                                    onChange={(event) => update({ tz: event.target.value })}
                                />
                                <p className="mn_CsEd_help">
                                    Five cron fields, in the time zone above. It may fire at most every{" "}
                                    {RoutineRules.minGapMinutes} minutes.
                                </p>
                            </Field>
                        </>
                    ) : (
                        <Field label="Trigger" htmlFor="mj-routine-trigger">
                            <select
                                id="mj-routine-trigger"
                                className="mn_Cs_input mn_Cs_select"
                                value={draft.triggerKind}
                                onChange={(event) => {
                                    const kind = event.target.value as RoutineTriggerKind;
                                    if (kind === draft.triggerKind) return;
                                    const initial = ROUTINE_TRIGGER_KINDS.find(
                                        (option) => option.kind === kind,
                                    )?.initial;
                                    update({
                                        triggerKind: kind,
                                        threshold: initial ?? draft.threshold,
                                        tiers: kind === "allowance_expiring" ? [...DEFAULT_ALLOWANCE_TIERS] : undefined,
                                    });
                                }}
                            >
                                {ROUTINE_TRIGGER_KINDS.map((option) => (
                                    <option key={option.kind} value={option.kind}>
                                        {option.label}
                                    </option>
                                ))}
                            </select>
                            {draft.tiers ? (
                                <TierEditorNew tiers={draft.tiers} onChange={(tiers) => update({ tiers })} />
                            ) : (
                                <div className="mn_CsEd_inline">
                                    <input
                                        type="number"
                                        className="mn_Cs_input mn_CsEd_num"
                                        aria-label={draft.triggerKind === "stalled" ? "Minutes" : "Percent"}
                                        min={range.min}
                                        max={range.max}
                                        step={range.step}
                                        value={Number.isFinite(draft.threshold) ? draft.threshold : ""}
                                        onChange={(event) => update({ threshold: event.target.valueAsNumber })}
                                    />
                                    <span>{triggerThresholdLabel(trigger)}</span>
                                </div>
                            )}
                            <p className="mn_CsEd_preview">{triggerWords(trigger)}</p>
                            <p className="mn_CsEd_help">
                                It fires once for each session or box that crosses the line, at most every{" "}
                                {RoutineRules.minGapMinutes} minutes.
                            </p>
                        </Field>
                    )}
                    {isNew && (
                        <div className="mn_CsEd_field mn_CsEd_switchRow">
                            <span className="mn_CsEd_switchLabel">Active</span>
                            <Switch
                                checked={draft.enabled}
                                label="Active"
                                onChange={(enabled) => update({ enabled })}
                            />
                        </div>
                    )}
                    {note && <FeedbackToast feedback={note} onExpire={() => setNote(undefined)} />}
                </div>
                {confirmingDelete ? (
                    <footer className="mn_Cs_foot mn_CsEd_confirm" role="group" aria-label="Delete this routine?">
                        <p className="mn_Cs_footNote">
                            Delete this routine? The Coordinator stops receiving it. This can&apos;t be undone.
                        </p>
                        <PillButton variant="outline" className="mn_Cs_pill" onClick={() => setConfirmingDelete(false)}>
                            Cancel
                        </PillButton>
                        <PillButton
                            variant="outline"
                            className="mn_Cs_pill mn_Cs_pill_destructive"
                            data-action="confirm-delete"
                            onClick={() => void remove()}
                        >
                            Delete
                        </PillButton>
                    </footer>
                ) : (
                    <footer className="mn_Cs_foot">
                        <ErrorLine>{error}</ErrorLine>
                        {routine && (
                            <button
                                type="button"
                                className="mn_Cs_link mn_Cs_link_danger mn_Cs_leading"
                                data-action="delete-routine"
                                onClick={() => setConfirmingDelete(true)}
                            >
                                Delete routine
                            </button>
                        )}
                        {routine && (
                            <PillButton
                                variant="outline"
                                className="mn_Cs_pill"
                                data-action="run-routine"
                                onClick={() => void run()}
                            >
                                Run now
                            </PillButton>
                        )}
                        <PillButton variant="outline" className="mn_Cs_pill" onClick={onDone}>
                            Cancel
                        </PillButton>
                        <PillButton type="submit" variant="filled" className="mn_Cs_pill" data-action="save-routine">
                            {busy ? "Saving…" : "Save"}
                        </PillButton>
                    </footer>
                )}
            </fieldset>
        </form>
    );
}

// ── Pin dialogs ───────────────────────────────────────────────────────────────────────────────

export function PinDialogNew({
    client,
    state,
    target,
    onClose,
}: {
    client: MatronJournalClient;
    state: ClientState;
    target: PinDialogTarget;
    onClose: () => void;
}): React.ReactElement {
    return target.kind === "edit" ? (
        <PinEditSheetNew client={client} state={state} convoId={target.convoId} onClose={onClose} />
    ) : (
        <MovePinSheetNew client={client} state={state} convoId={target.convoId} onClose={onClose} />
    );
}

/**
 * Pin to sidebar / Edit pin: the shared sheet, with the pin's preview, label and emoji.
 */
function PinEditSheetNew({
    client,
    state,
    convoId,
    onClose,
}: {
    client: MatronJournalClient;
    state: ClientState;
    convoId: string;
    onClose: () => void;
}): React.ReactElement {
    const existing = state.journalPins?.find((pin) => pin.convo_id === convoId);
    const conversation = state.conversations.find((candidate) => candidate.id === convoId);
    const [label, setLabel] = useState(
        () => existing?.label ?? pinLabelFromTitle(conversation ? conversationTitle(conversation) : ""),
    );
    const [emoji, setEmoji] = useState(() => existing?.emoji ?? "");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string>();
    const mountedRef = useSheetLifecycle(onClose);
    const trimmed = clampPinLabel(label);

    const save = async (): Promise<void> => {
        if (saving || !trimmed) return;
        setSaving(true);
        setError(undefined);
        const failure = await client.savePin(convoId, { label: trimmed, emoji: emoji.trim() });
        if (!mountedRef.current) return;
        setSaving(false);
        if (failure) setError(failure);
        else onClose();
    };

    return (
        <DeviceSheet
            id="mj-pin-sheet-title"
            title={existing ? "Edit pin" : "Pin to sidebar"}
            look="new"
            className="mn_PinSheet"
            showClose
            onClose={onClose}
            onSubmit={() => void save()}
            headAction={
                <button
                    type="submit"
                    className="mj_UploadConfirm_send mn_PinSheet_save"
                    data-action="save-pin"
                    disabled={saving || !trimmed}
                >
                    {existing ? "Save" : "Pin"}
                </button>
            }
        >
            <div>
                <div className="mn_PinSheet_preview">
                    <span className="mn_PinSheet_glyph" data-emoji={Boolean(emoji)} aria-hidden="true">
                        {pinGlyph({ label: trimmed || "?", emoji: emoji.trim() })}
                    </span>
                    <label className="mn_PinSheet_srOnly" htmlFor="mj-pin-label">
                        Name
                    </label>
                    <input
                        id="mj-pin-label"
                        type="text"
                        value={label}
                        maxLength={PIN_LABEL_MAX}
                        placeholder="Name"
                        data-autofocus
                        autoComplete="off"
                        onChange={(event) => setLabel(event.target.value)}
                    />
                </div>
                <p className="mj_DeviceSheet_muted mn_PinSheet_nameHint">
                    The name shows in place of the chat&apos;s title. With no emoji chosen, its first letter shows.
                </p>
            </div>
            <PinEmojiPicker emoji={emoji} letter={pinGlyph({ label: trimmed || "?", emoji: "" })} onPick={setEmoji} />
            {error && (
                <p className="mj_UploadConfirm_error" role="alert">
                    {error}
                </p>
            )}
        </DeviceSheet>
    );
}

const FIRST_LETTER = ["", "Use first letter"] as const;
const PIN_EMOJI = PIN_EMOJI_GROUPS.flatMap((group) => group.emoji);
const PIN_EMOJI_BROWSE_GROUPS = PIN_EMOJI_GROUPS.map((group, index) =>
    index === 0 ? { ...group, emoji: [FIRST_LETTER, ...group.emoji] } : group,
);

function pinEmojiKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
    const button = event.target as HTMLButtonElement;
    const index = buttons.indexOf(button);
    if (index < 0) return;

    switch (event.key) {
        case "Enter":
            event.preventDefault();
            button.click();
            break;
        case "ArrowLeft":
        case "ArrowRight":
            event.preventDefault();
            buttons[index + (event.key === "ArrowLeft" ? -1 : 1)]?.focus();
            break;
        case "ArrowUp":
        case "ArrowDown": {
            event.preventDefault();
            const up = event.key === "ArrowUp";
            const candidates = buttons.filter((tile) =>
                up ? tile.offsetTop < button.offsetTop : tile.offsetTop > button.offsetTop,
            );
            const rowTop = (up ? candidates.at(-1) : candidates[0])?.offsetTop;
            const row = candidates.filter((tile) => tile.offsetTop === rowTop);
            // A heading can leave a short row. Stay as close to the same column as possible.
            row.reduce(
                (nearest, tile) =>
                    Math.abs(tile.offsetLeft - button.offsetLeft) < Math.abs(nearest.offsetLeft - button.offsetLeft)
                        ? tile
                        : nearest,
                row[0],
            )?.focus();
            break;
        }
    }
}

function PinEmojiPicker({
    emoji,
    letter,
    onPick,
}: {
    emoji: string;
    letter: string;
    onPick: (value: string) => void;
}): React.ReactElement {
    const [open, setOpen] = useState(true);
    const [query, setQuery] = useState("");
    const [active, setActive] = useState("");
    const trigger = useRef<HTMLButtonElement>(null);
    const grid = useRef<HTMLDivElement>(null);
    const trimmed = query.trim();
    const needle = trimmed.toLowerCase().replaceAll("\uFE0F", "");
    const matches = trimmed
        ? PIN_EMOJI.filter(([glyph, name]) => needle && (glyph.replaceAll("\uFE0F", "") + " " + name).includes(needle))
        : [];
    if (isSingleEmoji(trimmed) && !matches.some(([glyph]) => glyph.replaceAll("\uFE0F", "") === needle)) {
        matches.unshift([trimmed, trimmed]);
    }
    const groups = trimmed ? [{ label: "", emoji: matches }] : PIN_EMOJI_BROWSE_GROUPS;
    const tabStop = groups.some((group) => group.emoji.some(([glyph]) => glyph === active))
        ? active
        : groups[0].emoji[0]?.[0];
    return (
        <div
            className="mn_PinPicker"
            data-escape-local={open ? "" : undefined}
            onKeyDownCapture={(event) => {
                if (event.key === "Escape" && open) {
                    event.preventDefault();
                    event.stopPropagation();
                    setOpen(false);
                    trigger.current?.focus();
                }
            }}
        >
            <div className="mn_PinPicker_tools">
                <button ref={trigger} type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
                    Emoji
                </button>
                {open && (
                    <div
                        className="mn_PinPicker_search"
                        onKeyDown={(event) => {
                            if (event.key === "Enter") event.preventDefault();
                            if (event.key !== "ArrowDown") return;
                            const first = grid.current?.querySelector("button");
                            if (!first) return;
                            event.preventDefault();
                            first.focus();
                        }}
                    >
                        <SearchCapsule
                            label="Search emoji"
                            placeholder="Search"
                            value={query}
                            onChange={(value) => {
                                setQuery(value);
                                setActive("");
                                if (grid.current) grid.current.scrollTop = 0;
                            }}
                        />
                    </div>
                )}
            </div>
            {open && (
                <div
                    className="mn_PinPicker_grid"
                    ref={grid}
                    role="group"
                    aria-label="Emoji picker"
                    onKeyDown={pinEmojiKeyDown}
                >
                    {groups.map((group) => (
                        <React.Fragment key={group.label}>
                            {group.label && <h3 className="mn_PinPicker_heading">{group.label}</h3>}
                            {group.emoji.map(([glyph, name]) => (
                                <button
                                    key={glyph}
                                    type="button"
                                    aria-label={name}
                                    title={name}
                                    aria-pressed={emoji === glyph}
                                    tabIndex={glyph === tabStop ? 0 : -1}
                                    onFocus={() => setActive(glyph)}
                                    onClick={() => onPick(glyph)}
                                >
                                    {glyph || letter}
                                </button>
                            ))}
                        </React.Fragment>
                    ))}
                    {trimmed && matches.length === 0 && (
                        <p className="mn_PinPicker_none" role="status">
                            Nothing matches “{trimmed}”.
                        </p>
                    )}
                </div>
            )}
            {!open && emoji && (
                <button type="button" onClick={() => onPick("")}>
                    Use first letter
                </button>
            )}
        </div>
    );
}

function MovePinSheetNew({
    client,
    state,
    convoId,
    onClose,
}: {
    client: MatronJournalClient;
    state: ClientState;
    convoId: string;
    onClose: () => void;
}): React.ReactElement {
    const pin = state.journalPins?.find((candidate) => candidate.convo_id === convoId);
    const [moving, setMoving] = useState(false);
    const [error, setError] = useState<string>();
    const mountedRef = useSheetLifecycle(onClose);
    const pinned = new Set(state.journalPins?.map((candidate) => candidate.convo_id) ?? []);
    const eligible = state.conversations.filter(
        (conversation: Conversation) =>
            !conversation.parent_convo_id && !state.archivedIds.has(conversation.id) && !pinned.has(conversation.id),
    );
    const chooser = useConversationChooser(eligible, state.agents);
    const candidates = chooser.view.conversations;

    const move = async (toConvoId: string): Promise<void> => {
        if (moving) return;
        setMoving(true);
        setError(undefined);
        const failure = await client.movePin(convoId, toConvoId);
        if (!mountedRef.current) return;
        setMoving(false);
        if (failure) setError(failure);
        else onClose();
    };

    return (
        <DeviceSheet id="mj-pin-move-title" title="Move pin" look="new" className="mn_PinSheet" onClose={onClose}>
            {pin && <p className="mj_DeviceSheet_muted">Point “{pin.label}” at another conversation.</p>}
            <div
                onKeyDown={(event) => {
                    if (!(event.target instanceof HTMLInputElement) || event.nativeEvent.isComposing) return;
                    const rows = Array.from(
                        event.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>(
                            "button[data-convo]:not(:disabled)",
                        ),
                    );
                    if (!rows.length) return;
                    if (event.key === "Enter") {
                        event.preventDefault();
                        rows[0].click();
                    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                        event.preventDefault();
                        rows[event.key === "ArrowDown" ? 0 : rows.length - 1].focus();
                    }
                }}
            >
                <ChooserFilter inputId="mn-pin-move-search" placeholder="Search" chooser={chooser} />
            </div>
            {candidates.length === 0 ? (
                <p className="mj_DeviceSheet_muted">No conversations to move the pin to.</p>
            ) : (
                <div
                    role="list"
                    aria-label="Conversations"
                    className="mn_PinSheet_list"
                    onKeyDown={(event) => {
                        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                        const rows = Array.from(
                            event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
                        );
                        const index = rows.indexOf(document.activeElement as HTMLButtonElement);
                        if (index < 0) return;
                        event.preventDefault();
                        rows[(index + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length]?.focus();
                    }}
                >
                    {candidates.map((conversation) => (
                        <button
                            key={conversation.id}
                            type="button"
                            role="listitem"
                            className="mn_PinSheet_row"
                            data-convo={conversation.id}
                            disabled={moving}
                            onClick={() => void move(conversation.id)}
                        >
                            <span className="mn_PinSheet_title">{displayTitle(conversation)}</span>
                        </button>
                    ))}
                </div>
            )}
            {error && (
                <p className="mj_UploadConfirm_error" role="alert">
                    {error}
                </p>
            )}
            <div className="mj_UploadConfirm_actions">
                <button type="button" onClick={onClose}>
                    Cancel
                </button>
            </div>
        </DeviceSheet>
    );
}

export function GoToNumberDialogNew({ client }: { client: MatronJournalClient }): React.ReactElement {
    return <GoToNumberDialog client={client} Sheet={DeviceSheet} />;
}
