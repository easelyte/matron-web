/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The chat's Tasks & decisions pane: a side panel beside the conversation, opened from the
 * checklist button in the chat header. A This chat / All switch picks whose items it lists; the
 * sections are Needs you, Tasks, Decisions and Done (see chatTaskSections). The "+" button opens a
 * small form that files a task, question or decision into this chat. Open tasks can be dragged into
 * a new order (or moved with Alt+Up / Alt+Down), which the journal's rank call records. A row opens
 * its item in the tracker. Below 700px wide the pane covers the chat, with its own close button.
 *
 * With the new tasks look a row opens its item inside the pane, in place of the list.
 */

import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { MatronJournalClient } from "../client";
import { ChevronLeftIcon, CloseIcon } from "../icons";
import type { SidebarMode } from "../new/tasks/TaskSidebarPlacement";
import { chatOverlayQuery } from "../new/shell/shell-layout";
import { useTasksLook } from "../tasks-look";
import { DetailBack } from "../new/shell/BackHistory";
import { ShellHistoryArrows } from "../new/shell/HistoryArrows";
import { useModalTabTrap } from "../use-focus-trap";
import { useSidePanelEscape } from "../new/side-panel/use-side-panel";
import {
    answerTo,
    type ChatTasksState,
    type Conversation,
    conversationTitle,
    type TrackerItem,
    type TrackerItemCreate,
} from "../types";
import { chatTaskSections } from "./chat-tasks";
import { DetailVariantContext } from "./detail-variant";
import { itemOriginTitle, kindLabel } from "./format";
import { ItemRow } from "./ItemRow";

const CREATABLE_KINDS: readonly TrackerItemCreate["kind"][] = ["task", "question", "decision"];
const TASK_DRAG_TYPE = "application/x-matron-task";
// Below this width the pane covers the chat (see tracker.pcss, and shell.pcss in the new frame),
// so it takes focus like a sheet.
const overlay = (): boolean => window.matchMedia?.(chatOverlayQuery()).matches ?? false;

export function ChatTasksPane({
    client,
    pane,
    convoId,
    conversations,
}: {
    client: MatronJournalClient;
    pane: ChatTasksState;
    convoId: string;
    conversations: Conversation[];
}): React.ReactElement {
    const scope = pane.allFor === convoId ? "all" : convoId;
    const isAll = scope === "all";
    const [creating, setCreating] = useState(false);
    // The new tasks look: the item opened inside the pane, if any (null: the list).
    const { requested, loading: skinLoading, parts: skin } = useTasksLook.useSkin();
    const newLook = !!skin;
    const canOpenInline = newLook || skinLoading;
    // Keep an already visible list clickable if the look is switched on while the pane is open.
    const showedCurrent = useRef(false);
    useLayoutEffect(() => {
        if (!requested || newLook) showedCurrent.current = !requested;
    }, [requested, newLook]);
    const [openNum, setOpenNum] = useState<number | null>(null);
    const opener = useRef<{ num: number; section: string | null; action: boolean } | null>(null);
    const returning = useRef(false);
    const answerFocus = useRef<{ button: HTMLButtonElement; section: HTMLElement; next: HTMLElement[] } | null>(null);
    const [answerError, setAnswerError] = useState<{ scope: string; message: string }>();
    const pendingAnswers = useRef(new Set<string>());
    const answerKeys = useRef(new Map<string, string>());
    const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
    const [mode, setMode] = useState<SidebarMode>();
    const cover = newLook && mode === "cover";
    const sheet = newLook && mode === "sheet";
    const coversChat = newLook && mode ? cover || sheet : overlay();
    const paneRef = useRef<HTMLElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    useModalTabTrap(paneRef, sheet);
    // Esc closes the pane (side-panel.ts); the new-item form's own Esc goes first.
    useSidePanelEscape(() => client.toggleChatTasks(false), true, paneRef);

    // Covering the chat, the pane takes focus on open and hands it back on close; beside the chat
    // it leaves focus where it was.
    useEffect(() => {
        if (!coversChat) return;
        const active = document.activeElement;
        const pane = paneRef.current;
        const chat = pane?.parentElement?.querySelector(".mj_ChatView_wrapper");
        const opener =
            active instanceof HTMLElement && active !== document.body && !pane?.contains(active) ? active : null;
        (closeRef.current ?? pane?.querySelector<HTMLElement>(".mj_TrackerBack"))?.focus({ preventScroll: true });
        return () => {
            const active = document.activeElement;
            const lost = !active || active === document.body || (pane?.contains(active) ?? false);
            if (!lost) return;
            // The phone's Tasks menu item disappears when it opens the sheet. Return to its trigger.
            for (const target of [
                opener,
                chat?.querySelector<HTMLElement>(".mj_ChatTasksToggle"),
                chat?.querySelector<HTMLElement>(".mj_HeaderOverflowTrigger"),
            ]) {
                if (!target?.isConnected) continue;
                target.focus({ preventScroll: true });
                if (document.activeElement === target) break;
            }
        };
    }, [coversChat]);

    // Every conversation switch, scope switch and reopen reloads the list.
    useEffect(() => {
        void client.loadChatTasks();
    }, [client, scope, convoId]);

    // The form, and an item opened inside the pane, belong to the chat they were opened in.
    useEffect(() => {
        setCreating(false);
        setOpenNum(null);
        opener.current = null;
        returning.current = false;
        answerFocus.current = null;
    }, [convoId]);

    // Shown only when it is this scope's list: a load for the previous one may still be on screen.
    const items = pane.scope === scope ? pane.items : undefined;
    const sections = useMemo(() => chatTaskSections(items ?? []), [items]);
    const state = newLook ? client.getSnapshot() : undefined;
    const agents = state?.agents;
    const missions = state?.missions;
    const boxes = useMemo(() => new Map(agents?.map((agent) => [agent.device_id, agent.name.trim()])), [agents]);
    const missionNames = useMemo(() => new Map(missions?.map((mission) => [mission.num, mission.title])), [missions]);
    const needsMissionNames = newLook && !missions && items?.some((item) => item.mission_num != null);
    useEffect(() => {
        if (needsMissionNames) void client.loadMissions();
    }, [client, needsMissionNames]);

    useLayoutEffect(() => {
        const pane = paneRef.current;
        if (returning.current && openNum === null) {
            returning.current = false;
            const source = opener.current;
            opener.current = null;
            if (!source || !pane) return;
            // An item can appear twice, or move to a different section while its detail is open.
            const selector = `.mn_FyRow[data-num="${source.num}"]`;
            const row =
                pane.querySelector(`section[aria-label="${source.section}"] ${selector}`) ??
                pane.querySelector(selector);
            const button = row?.querySelector<HTMLElement>(source.action ? ".mn_FyRow_button" : ".mn_FyRow_open");
            (
                button ??
                row?.querySelector<HTMLElement>(".mn_FyRow_open") ??
                pane.querySelector<HTMLElement>(`.mj_TrackerItemRow[aria-label*="number ${source.num},"]`) ??
                pane
            ).focus();
        }
        const target = answerFocus.current;
        if (target && (!target.button.isConnected || !target.button.disabled)) {
            answerFocus.current = null;
            if (document.activeElement !== document.body) return;
            const next = target.button.isConnected ? target.button : target.next.find((button) => button.isConnected);
            (next ?? (target.section.isConnected ? target.section : pane))?.focus();
        }
    });

    const onAnswer = useCallback(
        async (item: TrackerItem, label: string, button: HTMLButtonElement): Promise<void> => {
            if (pendingAnswers.current.has(item.id)) return;
            const slot = `${item.id}\n${label}`;
            const key = answerKeys.current.get(slot) ?? crypto.randomUUID();
            answerKeys.current.set(slot, key);
            pendingAnswers.current.add(item.id);
            const section = button.closest("section");
            if (document.activeElement === button && section) {
                const rows = Array.from(section.querySelectorAll<HTMLElement>(".mn_FyRow_open"));
                const index = rows.findIndex((open) => open.parentElement === button.parentElement);
                answerFocus.current = { button, section, next: rows.slice(index + 1) };
            }
            setBusy(new Set(pendingAnswers.current));
            setAnswerError(undefined);
            try {
                const result = await client.postTrackerComment(item.id, answerTo(item.consent, label), key);
                if (result.ok) answerKeys.current.delete(slot);
                else if (result.reason) setAnswerError({ scope, message: result.reason });
                await client.loadChatTasks();
            } finally {
                pendingAnswers.current.delete(item.id);
                setBusy(new Set(pendingAnswers.current));
            }
        },
        [client, scope],
    );
    const originTitles = useMemo(() => {
        const map = new Map<string, string>();
        for (const convo of conversations) map.set(convo.id, conversationTitle(convo));
        return map;
    }, [conversations]);
    const originTitle = (item: TrackerItem): string =>
        originTitles.get(item.origin_convo_id) ?? itemOriginTitle(item) ?? "Another chat";
    const openItem = useCallback(
        (num: number, button?: HTMLButtonElement): void => {
            if (!canOpenInline) {
                client.openTrackerItem(num);
                return;
            }
            answerFocus.current = null;
            opener.current = {
                num,
                section: button?.closest("section")?.getAttribute("aria-label") ?? null,
                action: button?.classList.contains("mn_FyRow_button") ?? false,
            };
            setOpenNum(num);
        },
        [client, canOpenInline],
    );
    useEffect(() => {
        if (openNum === null || canOpenInline) return;
        setOpenNum(null);
        const source = opener.current;
        opener.current = null;
        if (requested && source) client.openTrackerItem(source.num);
    }, [client, requested, canOpenInline, openNum]);
    const backToList = (): void => {
        returning.current = true;
        setOpenNum(null);
    };
    const closePane = (): void => client.toggleChatTasks(false);

    const now = Date.now();
    const row = (item: TrackerItem, describedBy?: string): React.ReactElement =>
        skin ? (
            <skin.TaskSidebarRow
                key={item.id}
                item={item}
                now={now}
                currentConvoId={convoId}
                originTitle={originTitle(item)}
                isAll={isAll}
                box={item.origin_device_id == null ? undefined : boxes.get(item.origin_device_id)}
                mission={item.mission_num == null ? undefined : missionNames.get(item.mission_num)}
                describedBy={describedBy}
                busy={busy.has(item.id)}
                onOpen={openItem}
                onAnswer={onAnswer}
            />
        ) : (
            <ItemRow
                key={item.id}
                describedBy={describedBy}
                item={item}
                scope={isAll ? "all" : "chat"}
                originTitle={originTitle(item)}
                currentConvoId={convoId}
                onOpen={openItem}
            />
        );

    const empty =
        sections.needsYou.length === 0 &&
        sections.tasks.length === 0 &&
        sections.decisions.length === 0 &&
        sections.done.length === 0;

    let body: React.ReactNode;
    if (pane.unsupported) {
        body = (
            <div className="mj_TrackerEmpty" role="status">
                <p className="mj_TrackerEmpty_title">Tracker not available</p>
                <p className="mj_TrackerEmpty_hint">Update the journal server to use items.</p>
            </div>
        );
    } else if (skinLoading && !showedCurrent.current) {
        body = (
            <div className="mj_TrackerEmpty" role="status">
                Loading…
            </div>
        );
    } else if (items === undefined) {
        body = skin ? (
            pane.error ? (
                <skin.TaskSidebarEmpty state="failure" onRetry={() => void client.loadChatTasks()} />
            ) : (
                <skin.TaskSidebarEmpty state="loading" />
            )
        ) : pane.error ? (
            <div className="mj_TrackerEmpty" role="status">
                <p className="mj_TrackerEmpty_title">Couldn't load items</p>
                <button type="button" className="mj_TrackerTextButton" onClick={() => void client.loadChatTasks()}>
                    Retry
                </button>
            </div>
        ) : (
            <div className="mj_TrackerEmpty" role="status">
                <p className="mj_TrackerEmpty_title">Loading…</p>
            </div>
        );
    } else if (empty) {
        body = skin ? (
            <skin.TaskSidebarEmpty state="empty" />
        ) : (
            <div className="mj_TrackerEmpty">
                <p className="mj_TrackerEmpty_title">Nothing tracked yet</p>
                <p className="mj_TrackerEmpty_hint">Questions, tasks and decisions the agent files appear here.</p>
            </div>
        );
    } else {
        body = (
            <>
                {sections.needsYou.length > 0 ? (
                    <section className="mj_TrackerSection" aria-label="Needs you" tabIndex={-1}>
                        <h2 className="mj_TrackerSection_header">Needs you</h2>
                        {sections.needsYou.map((item) => row(item))}
                    </section>
                ) : null}
                {sections.tasks.length > 0 ? (
                    <TaskSection client={client} newLook={newLook} tasks={sections.tasks} renderRow={row} />
                ) : null}
                {sections.decisions.length > 0 ? (
                    <section className="mj_TrackerSection" aria-label="Decisions">
                        <h2 className="mj_TrackerSection_header">Decisions</h2>
                        {sections.decisions.map((item) => row(item))}
                    </section>
                ) : null}
                {sections.done.length > 0 ? (
                    <section className="mj_TrackerSection" aria-label="Done">
                        <h2 className="mj_TrackerSection_header">Done</h2>
                        {sections.done.map((item) => row(item))}
                    </section>
                ) : null}
            </>
        );
    }

    const detailOpen = canOpenInline && openNum !== null;
    useLayoutEffect(() => {
        if (detailOpen && !skin) paneRef.current?.querySelector<HTMLElement>(".mj_TrackerBack")?.focus();
    }, [detailOpen, skin]);
    const actionError = pane.actionError ?? (answerError?.scope === scope ? answerError?.message : undefined);
    return (
        <DetailVariantContext.Provider value={newLook ? "new" : "current"}>
            {sheet && (
                <div
                    data-look="new"
                    className="mn_ChatTasksScrim"
                    aria-hidden="true"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => client.toggleChatTasks(false)}
                />
            )}
            <aside
                ref={paneRef}
                className="mj_ChatTasks"
                role={sheet ? "dialog" : undefined}
                aria-modal={sheet || undefined}
                aria-label="Tasks and decisions"
                data-side-panel=""
                tabIndex={-1}
                {...(newLook ? { "data-look": "new" } : !requested ? { "data-palette": "current" } : {})}
            >
                {skin ? <skin.TaskSidebarPlacement onModeChange={setMode} convoId={convoId} /> : null}
                {detailOpen ? (
                    skin ? (
                        <skin.TaskSidebarDetail
                            key={openNum}
                            client={client}
                            num={openNum}
                            revision={pane.items}
                            cover={cover}
                            onBack={cover ? closePane : backToList}
                            onClose={closePane}
                        />
                    ) : (
                        <div className="mj_TrackerEmpty">
                            <button type="button" className="mj_TrackerBack" onClick={backToList}>
                                Back to Tasks
                            </button>
                            <p role="status">Loading item…</p>
                        </div>
                    )
                ) : (
                    <>
                        <header className="mj_ChatTasks_header">
                            <h1 className="mj_ChatTasks_title">Tasks &amp; decisions</h1>
                            <DetailBack
                                ref={closeRef}
                                enabled={cover}
                                includeCurrent
                                onChoose={() => client.toggleChatTasks(false)}
                                className={
                                    cover ? "mj_BackButton mn_TaskPane_back" : "mj_IconButton mj_ChatTasks_close"
                                }
                                aria-label={cover ? "Back to chat" : "Close tasks and decisions"}
                                title={cover ? "Back to chat" : "Close"}
                                onClick={() => client.toggleChatTasks(false)}
                            >
                                {cover ? <ChevronLeftIcon aria-hidden /> : <CloseIcon aria-hidden />}
                            </DetailBack>
                            {!cover && <ShellHistoryArrows at="tasks" />}
                        </header>
                        <div className="mj_ChatTasks_toolbar">
                            <div
                                className="mj_TrackerInboxToggle mj_ChatTasks_scope"
                                role="tablist"
                                aria-label="Items to show"
                            >
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={!isAll}
                                    className={`mj_TrackerToggleTab${!isAll ? " mj_TrackerToggleTab_active" : ""}`}
                                    onClick={() => client.setChatTasksScope("chat")}
                                >
                                    This chat
                                </button>
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={isAll}
                                    className={`mj_TrackerToggleTab${isAll ? " mj_TrackerToggleTab_active" : ""}`}
                                    onClick={() => client.setChatTasksScope("all")}
                                >
                                    All
                                </button>
                            </div>
                            {pane.loading && items !== undefined ? (
                                <span className="mj_TrackerPane_spinner" aria-label="Refreshing" />
                            ) : null}
                            <button
                                type="button"
                                className="mj_IconButton mj_ChatTasks_new"
                                aria-label="New item"
                                title="New item"
                                aria-expanded={creating}
                                disabled={pane.unsupported}
                                onClick={() => setCreating((open) => !open)}
                            >
                                <PlusIcon />
                            </button>
                        </div>
                        {actionError ? (
                            <div className="mj_TrackerErrorBanner mj_ChatTasks_banner" role="alert">
                                <span>{actionError}</span>
                                <button
                                    type="button"
                                    className="mj_TrackerTextButton"
                                    onClick={() => {
                                        client.dismissChatTasksError();
                                        setAnswerError(undefined);
                                    }}
                                >
                                    OK
                                </button>
                            </div>
                        ) : null}
                        {pane.error && items !== undefined ? (
                            <div className="mj_TrackerStaleNotice" role="status">
                                Couldn't refresh, so this list may be out of date.{" "}
                                <button
                                    type="button"
                                    className="mj_TrackerTextButton"
                                    onClick={() => void client.loadChatTasks()}
                                >
                                    Retry
                                </button>
                            </div>
                        ) : null}
                        {creating ? <NewItemForm client={client} onDone={() => setCreating(false)} /> : null}
                        <div className="mj_ChatTasks_body">{body}</div>
                    </>
                )}
            </aside>
        </DetailVariantContext.Provider>
    );
}

function PlusIcon(): React.ReactElement {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <path d="M12 5v14M5 12h14" />
        </svg>
    );
}

/**
 * The open tasks, in rank order. Each row can be dragged to a new place; a line shows where it will
 * land. Alt+Up / Alt+Down on a focused row moves it by one, for the keyboard.
 */
function TaskSection({
    client,
    newLook,
    tasks,
    renderRow,
}: {
    client: MatronJournalClient;
    newLook: boolean;
    tasks: TrackerItem[];
    renderRow: (item: TrackerItem, describedBy?: string) => React.ReactElement;
}): React.ReactElement {
    const hintId = useId();
    const listRef = useRef<HTMLDivElement>(null);
    // The task a keyboard move was made on: once the list redraws in its new order, focus goes back
    // to its row (React may have moved that row's node, which drops focus in some browsers).
    const refocus = useRef<string | null>(null);
    useLayoutEffect(() => {
        const id = refocus.current;
        if (!id) return;
        refocus.current = null;
        const wrap = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-task-id]") ?? []).find(
            (el) => el.dataset.taskId === id,
        );
        // Only if focus was dropped, never taken from somewhere the user has moved on to.
        const active = document.activeElement;
        const dropped = !active || active === document.body || (listRef.current?.contains(active) ?? false);
        if (wrap && dropped && !wrap.contains(active)) wrap.querySelector<HTMLElement>("button")?.focus();
    }, [tasks]);
    const [dragging, setDragging] = useState<string | null>(null);
    // Where the dragged task would land: before the task at this index (tasks.length = the end).
    const [dropAt, setDropAt] = useState<number | null>(null);
    const movable = tasks.length > 1;

    // A drop before `slot` (an index in the full list) is index slot - 1 once the task is lifted
    // out from above it.
    const drop = (id: string, slot: number): void => {
        const from = tasks.findIndex((task) => task.id === id);
        if (from < 0) return;
        void client.moveChatTask(id, slot > from ? slot - 1 : slot);
    };
    const reset = (): void => {
        setDragging(null);
        setDropAt(null);
    };

    return (
        <section className="mj_TrackerSection" aria-label="Tasks">
            <h2 className="mj_TrackerSection_header">Tasks</h2>
            {movable ? (
                <p id={hintId} className="mj_SrOnly">
                    Alt+Up and Alt+Down move the focused task.
                    {newLook && " Hold Alt while dragging over text to select it."}
                </p>
            ) : null}
            <div
                ref={listRef}
                className="mj_ChatTasks_taskList"
                onDragOver={(event) => {
                    if (!dragging || !event.dataTransfer.types.includes(TASK_DRAG_TYPE)) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                }}
                onDrop={(event) => {
                    if (!dragging || !event.dataTransfer.types.includes(TASK_DRAG_TYPE)) return;
                    event.preventDefault();
                    const id = event.dataTransfer.getData(TASK_DRAG_TYPE) || dragging;
                    if (dropAt !== null) drop(id, dropAt);
                    reset();
                }}
            >
                {tasks.map((task, index) => (
                    <div
                        key={task.id}
                        className={`mj_ChatTasks_task${dragging === task.id ? " mj_ChatTasks_task_dragging" : ""}${
                            dropAt === index ? " mj_ChatTasks_task_dropBefore" : ""
                        }${dropAt === tasks.length && index === tasks.length - 1 ? " mj_ChatTasks_task_dropAfter" : ""}`}
                        data-task-id={task.id}
                        draggable={movable}
                        title={movable ? "Drag to reorder" : undefined}
                        onMouseDown={(event) => {
                            if (!newLook || !movable || !event.altKey || event.button !== 0) return;
                            if (!(event.target as Element).closest(".mn_FyRow_open")) return;
                            // Let the browser select text when Alt is held, even on a draggable ancestor.
                            const task = event.currentTarget;
                            task.draggable = false;
                            const listeners = new AbortController();
                            const restore = (): void => {
                                task.draggable = true;
                                listeners.abort();
                            };
                            window.addEventListener("mouseup", restore, { signal: listeners.signal });
                            window.addEventListener("blur", restore, { signal: listeners.signal });
                        }}
                        onClickCapture={(event) => {
                            const selection = newLook && event.detail > 0 ? window.getSelection() : null;
                            if (
                                selection &&
                                !selection.isCollapsed &&
                                event.currentTarget.contains(selection.anchorNode)
                            )
                                event.stopPropagation();
                        }}
                        onDragStart={(event) => {
                            // Preserve native drags from links and selections inside the task.
                            if (newLook && event.target !== event.currentTarget) return;
                            event.dataTransfer.setData(TASK_DRAG_TYPE, task.id);
                            event.dataTransfer.effectAllowed = "move";
                            setDragging(task.id);
                        }}
                        onDragOver={(event) => {
                            if (!dragging) return;
                            const box = event.currentTarget.getBoundingClientRect();
                            const after = event.clientY > box.top + box.height / 2;
                            setDropAt(after ? index + 1 : index);
                        }}
                        onDragEnd={reset}
                        onKeyDown={(event) => {
                            if (!movable || !event.altKey) return;
                            if (newLook && !(event.target as Element).matches(".mn_FyRow_open")) return;
                            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                            event.preventDefault();
                            const next = event.key === "ArrowUp" ? index - 1 : index + 1;
                            if (next < 0 || next >= tasks.length) return;
                            refocus.current = task.id;
                            void client.moveChatTask(task.id, next);
                        }}
                    >
                        {renderRow(task, movable ? hintId : undefined)}
                    </div>
                ))}
            </div>
        </section>
    );
}

/**
 * The create form: kind, title and Markdown details, with Cancel and Add. Add stays off until there
 * is a title; a refusal is said beside the form, which keeps what was typed.
 */
function NewItemForm({ client, onDone }: { client: MatronJournalClient; onDone: () => void }): React.ReactElement {
    const [kind, setKind] = useState<TrackerItemCreate["kind"]>("task");
    const [title, setTitle] = useState("");
    const [details, setDetails] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const titleRef = useRef<HTMLInputElement>(null);
    // One key per draft: a retry of the same draft reuses it, so the journal dedupes a create that
    // landed but whose answer was lost. Any edit makes it a new draft with a new key.
    const draftKey = useRef<string>(crypto.randomUUID());
    // Only a real change does: re-tapping the selected kind keeps the draft (and its key).
    const edit =
        <T,>(current: T, set: (value: T) => void) =>
        (value: T): void => {
            if (value === current) return;
            draftKey.current = crypto.randomUUID();
            set(value);
        };
    const titleId = useId();
    const detailsId = useId();

    useEffect(() => titleRef.current?.focus(), []);

    const submit = async (): Promise<void> => {
        if (busy || !title.trim()) return;
        setBusy(true);
        setError(null);
        const outcome = await client.createChatItem({ kind, title, body: details }, draftKey.current);
        setBusy(false);
        if (outcome.ok) onDone();
        else setError(outcome.reason);
    };

    return (
        <form
            className="mj_ChatTasks_form"
            aria-label="New item"
            onSubmit={(event) => {
                event.preventDefault();
                void submit();
            }}
            onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                onDone();
            }}
        >
            <div className="mj_TrackerSegment mj_ChatTasks_kind" role="group" aria-label="Kind">
                {CREATABLE_KINDS.map((option) => (
                    <button
                        key={option}
                        type="button"
                        aria-pressed={kind === option}
                        disabled={busy}
                        onClick={() => edit(kind, setKind)(option)}
                    >
                        {kindLabel(option)}
                    </button>
                ))}
            </div>
            <label className="mj_SrOnly" htmlFor={titleId}>
                Title
            </label>
            <input
                ref={titleRef}
                id={titleId}
                type="text"
                className="mj_TrackerInput"
                placeholder="Title"
                value={title}
                maxLength={200}
                disabled={busy}
                onChange={(event) => edit(title, setTitle)(event.target.value)}
            />
            <label className="mj_SrOnly" htmlFor={detailsId}>
                Details
            </label>
            <textarea
                id={detailsId}
                className="mj_TrackerTextarea mj_ChatTasks_details"
                placeholder="Details (Markdown)"
                value={details}
                disabled={busy}
                rows={3}
                onChange={(event) => edit(details, setDetails)(event.target.value)}
            />
            {error ? (
                <p className="mj_TrackerMemoryForm_error" role="alert">
                    {error}
                </p>
            ) : null}
            <div className="mj_TrackerConfirm_actions">
                <button type="button" className="mj_TrackerTextButton" disabled={busy} onClick={onDone}>
                    Cancel
                </button>
                <button type="submit" className="mj_TrackerButton" disabled={busy || !title.trim()}>
                    {busy ? "Adding…" : "Add"}
                </button>
            </div>
        </form>
    );
}
