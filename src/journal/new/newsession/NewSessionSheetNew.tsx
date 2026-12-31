/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The New Chat sheet (New session): one sheet, top to bottom — the box (every agent box with its
 * state and capacity, Near limit and Most spare, Wake for an asleep one), the folder on that box,
 * the session (agent, model, effort, browser tools), a first task, then Start; the × , Escape or
 * the scrim close it. Starts through openStarted (new-session-ui.tsx); this module loads only when
 * the sheet first opens. It pre-fills from per-box defaults stored by earlier versions, and never
 * writes them.
 */

import { WAKING, WAKE_FAILED, wakeAction } from "../boxes/wake-copy";
import React, {
    useCallback,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
} from "react";
import { PrototypeIcon } from "../prototype-icon";
import { createPortal } from "react-dom";

import { wakeUntilAnswer, type RowWake } from "../../box-wake";
import { type MatronJournalClient } from "../../client";
import { CheckIcon, CloseIcon } from "../../icons";
import { lookAttribute } from "../../look";
import {
    type AgentKind,
    readLastChoices,
    readRememberedDefaults,
    type SessionOptions,
    writeLastChoices,
} from "../../new-session";
import { openStarted } from "../../new-session-ui";
import { effectiveStatus } from "../../ops/model";
import { type BoxDefaults, type DeviceDTO } from "../../types";
import { useFocusTrap } from "../../use-focus-trap";
import { useMinuteClock } from "../../use-minute-clock";
import { PillButton, PopoverMenu, type MenuCloseReason } from "../primitives/primitives";
import { canWake, capacityLine, pickerBoxes, stateWord, type PickerBox } from "./model";
import "../legacy-palette.pcss";
import "./newsession.pcss";

const BAD_FOLDER = "That folder doesn’t exist on the box.";

function boxName(box: DeviceDTO): string {
    return box.name?.trim() || `Agent ${box.device_id}`;
}

function FolderIcon(): React.ReactElement {
    return <PrototypeIcon name="folder" className="mn_Ns_folderIcon" />;
}

/** A radio the arrow keys may land on: neither disabled nor aria-disabled. */
const ENABLED_RADIO = '[role="radio"]:not(:disabled):not([aria-disabled="true"])';

/**
 * Arrow keys move the pick through a radio group (the radiogroup pattern: roving tabindex, the
 * checked radio is the group's one tab stop). `locked` = picks are frozen (a start in flight).
 */
function radioKeys(locked: boolean): (event: React.KeyboardEvent<HTMLElement>) => void {
    return (event) => {
        const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
        if (!forward && event.key !== "ArrowUp" && event.key !== "ArrowLeft") return;
        event.preventDefault();
        if (locked) return;
        const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(ENABLED_RADIO)];
        if (!options.length) return;
        const index = options.indexOf(document.activeElement as HTMLButtonElement);
        const next = options[(index + (forward ? 1 : -1) + options.length) % options.length];
        next.focus();
        next.click();
    };
}

/** The radio that takes Tab: the checked one, else the first enabled one. */
function tabStop<T>(items: T[], checked: (item: T) => boolean, enabled: (item: T) => boolean): T | undefined {
    return items.find((item) => checked(item) && enabled(item)) ?? items.find(enabled);
}

type Roster = { step: "loading" } | { step: "error" } | { step: "ready"; devices: DeviceDTO[] };
type Options =
    | { step: "none" }
    | { step: "loading"; box: DeviceDTO }
    | { step: "error"; box: DeviceDTO }
    | { step: "form"; box: DeviceDTO; options: SessionOptions; defaultFolder?: string };

/** What the sheet has learnt about a box since it opened: up (it answered) or down (unreachable). */
type Mark = { up: boolean; at: number };

function Segmented<T extends string>({
    labelId,
    choices,
    value,
    disabled,
    locked,
    onChange,
}: {
    labelId: string;
    choices: Array<{ value: T; label: string }>;
    value: T;
    /** Not offered (Codex): nothing checked, nothing focusable. */
    disabled?: boolean;
    /** Frozen while a start is in flight: focusable, but no change. */
    locked: boolean;
    onChange: (value: T) => void;
}): React.ReactElement {
    const stop = tabStop(
        choices,
        (choice) => choice.value === value,
        () => !disabled,
    );
    return (
        <div className="mn_Ns_seg" role="radiogroup" aria-labelledby={labelId} onKeyDown={radioKeys(locked)}>
            {choices.map((choice) => (
                <button
                    key={choice.value}
                    type="button"
                    role="radio"
                    className="mn_Ns_segItem"
                    aria-checked={!disabled && value === choice.value}
                    aria-disabled={locked || undefined}
                    tabIndex={choice === stop ? 0 : -1}
                    disabled={disabled}
                    onClick={() => {
                        if (!locked) onChange(choice.value);
                    }}
                >
                    {choice.label}
                </button>
            ))}
        </div>
    );
}

/**
 * The Model row's control: a button showing the current model that opens a menu of the box's
 * models (the same choices the current look's select offers). "Default" is the box's default when
 * the box names none. Escape or a choice closes the menu and gives focus back to the button.
 */
function ModelPick({
    labelId,
    options,
    value,
    disabled,
    locked,
    onChange,
}: {
    labelId: string;
    options: SessionOptions;
    value: string;
    disabled: boolean;
    locked: boolean;
    onChange: (value: string) => void;
}): React.ReactElement {
    const [at, setAt] = useState<{ x: number; y: number } | null>(null);
    const button = useRef<HTMLButtonElement>(null);
    const choices = [
        ...(options.defaultModel && value ? [] : [{ value: "", label: "Default" }]),
        ...options.models.map((option) => ({
            value: option.value,
            label: option.value === options.defaultModel ? `${option.label} (box default)` : option.label,
        })),
    ];
    const current = (value && options.models.find((option) => option.value === value)?.label) || value || "Default";
    const open = (): void => {
        const rect = button.current?.getBoundingClientRect();
        if (!rect) return;
        const gap = Number.parseFloat(getComputedStyle(button.current!).getPropertyValue("--matron-space-2")) || 0;
        setAt({ x: rect.right, y: rect.bottom + gap });
    };
    const close = useCallback((reason: MenuCloseReason): void => {
        setAt(null);
        if (reason !== "outside") button.current?.focus();
    }, []);
    // A picked agent that takes no model (Codex) closes the menu.
    useEffect(() => {
        if (disabled) setAt(null);
    }, [disabled]);
    return (
        <>
            <button
                ref={button}
                type="button"
                className="mn_Ns_model"
                aria-haspopup="menu"
                aria-expanded={at !== null}
                aria-labelledby={`${labelId} ${labelId}-value`}
                aria-disabled={locked || undefined}
                disabled={disabled}
                onClick={() => {
                    if (locked) return;
                    if (at) setAt(null);
                    else open();
                }}
                onKeyDown={(event) => {
                    if (locked || at || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
                    event.preventDefault();
                    open();
                }}
            >
                <span className="mn_Ns_modelText" id={`${labelId}-value`}>
                    {current}
                </span>
            </button>
            {at && (
                <PopoverMenu
                    at={at}
                    align="end"
                    anchor={button}
                    className="mn_Ns_menu mn_Menu_opaque"
                    label="Model"
                    onClose={close}
                    items={choices.map((choice) => ({
                        label: choice.label,
                        icon: choice.value === value ? <CheckIcon /> : undefined,
                        checked: choice.value === value,
                        onSelect: () => {
                            if (choice.value !== value) onChange(choice.value);
                        },
                    }))}
                />
            )}
        </>
    );
}

/** The New Chat sheet for both the Chats list and the Coordinator chooser. */
export function NewSessionSheetNew({
    client,
    onClose: close,
    title = "New session",
    initialModel,
    onCreated,
}: {
    client: MatronJournalClient;
    /** `started` = closed because a session started (focus then stays with the new chat). */
    onClose: (started?: boolean) => void;
    title?: string;
    /** A model picked in the Coordinator chooser, used only if the chosen box offers it. */
    initialModel?: string;
    /** Called after the created conversation has opened. */
    onCreated?: (convoId: string) => void;
}): React.ReactElement {
    const [roster, setRoster] = useState<Roster>({ step: "loading" });
    const [options, setOptions] = useState<Options>({ step: "none" });
    const optionsRef = useRef(options);
    optionsRef.current = options;
    const [folder, setFolder] = useState<string | "other" | "">("");
    const [other, setOther] = useState("");
    const [folderError, setFolderError] = useState<string>();
    const [error, setError] = useState<string>();
    const [agent, setAgent] = useState<AgentKind>("claude");
    const [model, setModel] = useState("");
    const [effort, setEffort] = useState("");
    const [browser, setBrowser] = useState(false);
    const [task, setTask] = useState("");
    const [starting, setStarting] = useState(false);
    const [uncertain, setUncertain] = useState(false);
    const [rowWakes, setRowWakes] = useState<Record<number, RowWake>>({});
    const [marks, setMarks] = useState<Record<number, Mark>>({});
    const openedAt = useRef(Date.now()).current;
    const mountedRef = useRef(true);
    const dismissedRef = useRef(false);
    const requestRef = useRef(0);
    const wakingRef = useRef(new Set<number>());
    const focusedFolderRef = useRef(false);
    const dialogRef = useRef<HTMLDivElement>(null);
    const scrimRef = useRef<HTMLDivElement>(null);
    useFocusTrap(scrimRef);
    const otherRef = useRef<HTMLInputElement>(null);
    const ids = useId();
    // One key per start intent: kept only for an identical retry after an uncertain start (the box
    // then answers with the session it may already have made), new as soon as any pick changes.
    const intentRef = useRef<{ key: string; picks: string } | null>(null);
    // The Coordinator flow can return to its chooser while a start is pending.
    const closeDisabled = starting && !onCreated;
    const onClose = (): void => {
        if (closeDisabled) return;
        dismissedRef.current = true;
        close(false);
    };
    const boxStatuses = useSyncExternalStore(client.subscribe, () => client.getSnapshot().boxStatuses);
    const storedDefaults = useSyncExternalStore(client.subscribe, () => client.getSnapshot().boxDefaults?.boxes);
    const now = useMinuteClock();

    const mark = useCallback((id: number, up: boolean): void => {
        setMarks((current) => ({ ...current, [id]: { up, at: Date.now() } }));
    }, []);

    /**
     * Whether a box is up now: a box report newer than anything the sheet learnt says so (only a
     * connected bridge reports); else what the sheet learnt (a wake, a refused ask); else the roster.
     */
    const isUp = useCallback(
        (device: DeviceDTO): boolean => {
            const learnt = marks[device.device_id];
            const report = boxStatuses[device.device_id]?.reported_at;
            if (typeof report === "number" && report > (learnt?.at ?? openedAt)) return true;
            return learnt ? learnt.up : device.connected;
        },
        [marks, boxStatuses, openedAt],
    );

    const loadBox = useCallback(
        (box: DeviceDTO): void => {
            const request = ++requestRef.current;
            setOptions({ step: "loading", box });
            setError(undefined);
            setFolderError(undefined);
            client.sessionOptions(box.device_id).then(
                (offer) => {
                    if (!mountedRef.current || request !== requestRef.current) return;
                    const defaults = readRememberedDefaults(box.device_id);
                    const last = readLastChoices(client.getSnapshot().session, box.device_id);
                    const defaultFolder = defaults?.folder || offer.defaultFolder;
                    const prunePick = (choices: SessionOptions["models"], value?: string): string | undefined =>
                        value === "" || choices.some((option) => option.value === value) ? value : undefined;
                    setFolder(
                        [last?.folder, defaultFolder].find((path) =>
                            offer.folders.some((entry) => entry.path === path),
                        ) ??
                            offer.folders[0]?.path ??
                            "",
                    );
                    setAgent(
                        [last?.agent, defaults?.agent ?? offer.defaultAgent ?? "claude"].find(
                            (agent) => agent && offer.agents.includes(agent),
                        ) ?? offer.agents[0],
                    );
                    const rememberedModel = prunePick(offer.models, last?.model);
                    setModel(
                        initialModel !== undefined
                            ? (prunePick(offer.models, initialModel) ?? "")
                            : (rememberedModel ??
                                  (last?.model === "default"
                                      ? ""
                                      : (prunePick(offer.models, defaults?.model || undefined) ??
                                        offer.defaultModel ??
                                        ""))),
                    );
                    setEffort(
                        prunePick(offer.effortOptions, last?.effort) ??
                            prunePick(offer.effortOptions, defaults?.effort) ??
                            "",
                    );
                    setOptions({ step: "form", box, options: offer, defaultFolder });
                },
                (failure: unknown) => {
                    if (!mountedRef.current || request !== requestRef.current) return;
                    if ((failure as { reach?: boolean } | undefined)?.reach) mark(box.device_id, false);
                    setOptions({ step: "error", box });
                },
            );
        },
        [client, initialModel, mark],
    );

    const load = useCallback((): void => {
        setRoster({ step: "loading" });
        client.listAgents().then(
            (devices) => {
                if (!mountedRef.current) return;
                setRoster({ step: "ready", devices });
                const first = devices.find((candidate) => candidate.connected);
                if (first) loadBox(first);
                else setOptions({ step: "none" });
            },
            () => {
                if (mountedRef.current) setRoster({ step: "error" });
            },
        );
    }, [client, loadBox]);

    useEffect(() => {
        mountedRef.current = true;
        load();
        return () => {
            mountedRef.current = false;
        };
    }, [load]);

    // Wakes an asleep box from its row; several can wake at once. A box that answers turns Online
    // where it stands, and becomes the pick only when no box was picked yet.
    const wake = async (device: DeviceDTO): Promise<void> => {
        const id = device.device_id;
        if (wakingRef.current.has(id)) return;
        wakingRef.current.add(id);
        setRowWakes((current) => ({ ...current, [id]: "waking" }));
        const outcome = await wakeUntilAnswer(client, id, () => !mountedRef.current || dismissedRef.current);
        wakingRef.current.delete(id);
        if (outcome === "gone") return;
        if (outcome !== "up") {
            setRowWakes((current) => ({ ...current, [id]: "failed" }));
            return;
        }
        setRowWakes(({ [id]: _woken, ...rest }) => rest);
        mark(id, true);
        if (optionsRef.current.step === "none") loadBox(device);
    };

    // Focus lands on the selected folder the first time the form is up, as in the current sheet.
    const formReady = options.step === "form";
    useLayoutEffect(() => {
        if (!formReady || focusedFolderRef.current) return;
        focusedFolderRef.current = true;
        const list = dialogRef.current?.querySelector<HTMLElement>(".mn_Ns_folders");
        const selected = list?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
        (selected ?? list?.querySelector<HTMLElement>('[role="radio"]'))?.focus();
    }, [formReady]);

    const form = options.step === "form" ? options : undefined;
    const codex = agent === "codex";
    const locked = starting;
    const boxes = useMemo(() => {
        if (roster.step !== "ready") return [];
        const defaults = new Map<number, BoxDefaults>(
            (storedDefaults ?? []).map((box) => [box.device_id, box.defaults]),
        );
        return pickerBoxes(
            roster.devices.map((device) => ({ ...device, connected: isUp(device) })),
            (device) => effectiveStatus(device, boxStatuses),
            (id) => defaults.get(id),
            now,
        );
    }, [roster, boxStatuses, storedDefaults, now, isUp]);

    const rosterUnavailable = boxes.length === 0;
    const pickedId = options.step === "none" ? undefined : options.box.device_id;
    const boxStop = tabStop(
        boxes,
        (box) => box.device.device_id === pickedId,
        (box) => box.device.connected,
    );

    const submit = async (): Promise<void> => {
        if (!form || starting) return;
        const workdir = folder === "other" ? other.trim() : folder;
        if (folder === "other" && !workdir) {
            setFolderError(BAD_FOLDER);
            otherRef.current?.focus();
            return;
        }
        setStarting(true);
        setError(undefined);
        setFolderError(undefined);
        const box = form.box.device_id;
        const showAgents = form.options.agents.length > 1;
        const withBrowser = !codex && browser;
        const choice = {
            model: codex || !model ? undefined : model,
            agent: showAgents ? agent : undefined,
            effort: codex || !effort ? undefined : effort,
        };
        const picks = JSON.stringify([box, workdir, withBrowser, choice.agent, choice.model, choice.effort]);
        if (intentRef.current?.picks !== picks) intentRef.current = { key: crypto.randomUUID(), picks };
        const session = client.getSnapshot().session;
        const outcome = await client.startSessionRpc(box, workdir, withBrowser, {
            ...choice,
            idempotencyKey: intentRef.current.key,
        });
        if (outcome.kind === "created") {
            if (onCreated && (!mountedRef.current || dismissedRef.current)) return;
            if (!onCreated && client.getSnapshot().session === session) {
                writeLastChoices(session, box, {
                    folder: workdir,
                    agent,
                    model: codex ? undefined : model,
                    effort: codex ? undefined : effort,
                });
            }
            const opened = openStarted(client, outcome.convoId, task);
            if (onCreated) await opened;
            if (mountedRef.current && !dismissedRef.current) {
                close(true);
                onCreated?.(outcome.convoId);
            }
            return;
        }
        if (!mountedRef.current) return;
        setStarting(false);
        if (outcome.kind === "uncertain") {
            setUncertain(true);
            return;
        }
        // A definite refusal: the next try is a new intent.
        intentRef.current = null;
        if (outcome.reach) mark(box, false);
        // The picks are frozen while a start is in flight, but an answer about a box that is no
        // longer the pick must never land on another box's form.
        const current = optionsRef.current;
        if (current.step !== "form" || current.box.device_id !== box) return;
        if (outcome.code === "bad_workdir") {
            setFolderError(BAD_FOLDER);
            if (folder !== "other") {
                setFolder("other");
                setOther(workdir);
            }
            requestAnimationFrame(() => otherRef.current?.focus());
            return;
        }
        setError(outcome.message);
    };

    const errorId = `${ids}-folder-error`;
    const sec = (name: string): string => `${ids}-${name}`;
    const anyUp = boxes.some((box) => box.device.connected);
    const wakeable = (box: PickerBox): boolean => (onCreated ? !box.device.connected : canWake(box.row));
    const defaultEffortLabel = (): string => {
        const known = form?.options.defaultEffort;
        if (!known) return "Box default";
        const label = form?.options.effortOptions.find((option) => option.value === known)?.label ?? known;
        return `Box default (${label.toLowerCase()})`;
    };
    const effortChoices = form ? [{ value: "", label: defaultEffortLabel() }, ...form.options.effortOptions] : [];
    const folderChoices: Array<string> = form ? [...form.options.folders.map((entry) => entry.path), "other"] : [];
    const folderStop = tabStop(
        folderChoices,
        (choice) => choice === folder,
        () => true,
    );

    // On document.body, like the new look's other sheets, so no ancestor of the opener (a hidden
    // sidebar on a phone) can hide or clip it.
    return createPortal(
        <div
            {...lookAttribute("new")}
            ref={scrimRef}
            className="mn_NsScrim"
            onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                onClose();
            }}
        >
            <div
                className="mn_NsPlace"
                onClick={(event) => {
                    if (event.target === event.currentTarget) onClose();
                }}
            >
                <div
                    ref={dialogRef}
                    className="mn_Ns"
                    data-roster-unavailable={rosterUnavailable || undefined}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby={sec("title")}
                >
                    <header className="mn_Ns_head">
                        <h2 className="mn_Ns_title" id={sec("title")}>
                            {title}
                        </h2>
                        <button
                            type="button"
                            className="mn_Ns_close"
                            aria-label="Close"
                            disabled={closeDisabled}
                            onClick={onClose}
                        >
                            <CloseIcon />
                        </button>
                    </header>
                    <div className="mn_Ns_body">
                        {roster.step === "loading" && (
                            <p className="mn_Ns_note mn_Ns_rosterNote" role="status">
                                <span className="mj_Spinner" aria-hidden="true" /> Loading…
                            </p>
                        )}
                        {roster.step === "error" && (
                            <p className="mn_Ns_note mn_Ns_rosterNote mn_Ns_error" role="alert">
                                Couldn’t reach the box.{" "}
                                <button type="button" className="mn_Ns_link" onClick={load}>
                                    Retry
                                </button>
                            </p>
                        )}
                        {roster.step === "ready" && boxes.length === 0 && (
                            <p className="mn_Ns_note mn_Ns_rosterNote">No box connected</p>
                        )}
                        {uncertain && (
                            <p className="mn_Ns_note" role="status">
                                May have started. Check your list before trying again.
                            </p>
                        )}
                        {!uncertain && boxes.length > 0 && (
                            <section className="mn_Ns_section" aria-labelledby={sec("box")}>
                                <h3 className="mn_Ns_sec" id={sec("box")}>
                                    Box
                                </h3>
                                {/* Two columns: the radios (one group) and, beside each, its check or
                                    Wake, which is a button of its own outside the group. */}
                                <div className="mn_Ns_list mn_Ns_boxGrid">
                                    <div
                                        className="mn_Ns_boxes"
                                        role="radiogroup"
                                        aria-labelledby={sec("box")}
                                        onKeyDown={radioKeys(locked)}
                                    >
                                        {boxes.map((box, index) => (
                                            <BoxPick
                                                key={box.device.device_id}
                                                box={box}
                                                index={index}
                                                selected={box.device.device_id === pickedId}
                                                tabStop={box === boxStop}
                                                locked={locked}
                                                wake={wakeable(box) ? rowWakes[box.device.device_id] : undefined}
                                                onPick={() => {
                                                    if (!locked && box.device.device_id !== pickedId)
                                                        loadBox(box.device);
                                                }}
                                            />
                                        ))}
                                    </div>
                                    {boxes.map((box, index) => (
                                        <BoxTrail
                                            key={box.device.device_id}
                                            box={box}
                                            index={index}
                                            selected={box.device.device_id === pickedId}
                                            wake={rowWakes[box.device.device_id]}
                                            wakeable={wakeable(box)}
                                            onWake={() => void wake(box.device)}
                                        />
                                    ))}
                                </div>
                                {!anyUp && (
                                    <p className="mn_Ns_hint">
                                        {boxes.some(wakeable)
                                            ? "Wake a box to start a session on it."
                                            : "No box connected"}
                                    </p>
                                )}
                            </section>
                        )}
                        {!uncertain && options.step === "loading" && (
                            <p className="mn_Ns_note" role="status">
                                <span className="mj_Spinner" aria-hidden="true" /> Loading {boxName(options.box)}…
                            </p>
                        )}
                        {!uncertain && options.step === "error" && (
                            <p className="mn_Ns_note mn_Ns_error" role="alert">
                                Couldn’t reach the box.{" "}
                                <button type="button" className="mn_Ns_link" onClick={() => loadBox(options.box)}>
                                    Retry
                                </button>
                            </p>
                        )}
                        {!uncertain && form && (
                            <>
                                <section className="mn_Ns_section" aria-labelledby={sec("folder")}>
                                    <h3 className="mn_Ns_sec" id={sec("folder")}>
                                        Folder on {boxName(form.box)}
                                    </h3>
                                    <div
                                        className="mn_Ns_list mn_Ns_folders"
                                        role="radiogroup"
                                        aria-labelledby={sec("folder")}
                                        onKeyDown={radioKeys(locked)}
                                    >
                                        {form.options.folders.map((entry) => (
                                            <button
                                                key={entry.path}
                                                type="button"
                                                className="mn_Ns_row mn_Ns_folder"
                                                role="radio"
                                                aria-checked={folder === entry.path}
                                                aria-disabled={locked || undefined}
                                                tabIndex={entry.path === folderStop ? 0 : -1}
                                                title={entry.path}
                                                onClick={() => {
                                                    if (locked) return;
                                                    setFolder(entry.path);
                                                    setFolderError(undefined);
                                                }}
                                            >
                                                <FolderIcon />
                                                <span className="mn_Ns_path">{entry.path}</span>
                                                {entry.path === form.defaultFolder && (
                                                    <span className="mn_Ns_tag mn_Ns_tag_default">default</span>
                                                )}
                                                <span className="mn_Ns_trail">
                                                    {folder === entry.path && <CheckIcon className="mn_Ns_check" />}
                                                </span>
                                            </button>
                                        ))}
                                        <button
                                            type="button"
                                            className="mn_Ns_row mn_Ns_folder"
                                            role="radio"
                                            aria-checked={folder === "other"}
                                            aria-disabled={locked || undefined}
                                            tabIndex={folderStop === "other" ? 0 : -1}
                                            onClick={() => {
                                                if (locked) return;
                                                setFolder("other");
                                                requestAnimationFrame(() => otherRef.current?.focus());
                                            }}
                                        >
                                            <span className="mn_Ns_otherLabel">Other folder…</span>
                                            <span className="mn_Ns_trail">
                                                {folder === "other" && <CheckIcon className="mn_Ns_check" />}
                                            </span>
                                        </button>
                                    </div>
                                    {folder === "other" && (
                                        <input
                                            ref={otherRef}
                                            className="mn_Ns_input"
                                            type="text"
                                            aria-label="Other folder"
                                            placeholder="/path/on/the/box"
                                            value={other}
                                            readOnly={locked}
                                            aria-invalid={Boolean(folderError)}
                                            aria-describedby={folderError ? errorId : undefined}
                                            onChange={(event) => {
                                                setOther(event.target.value);
                                                setFolderError(undefined);
                                            }}
                                        />
                                    )}
                                    {folderError && (
                                        <span className="mn_Ns_fieldError" id={errorId} role="alert">
                                            {folderError}
                                        </span>
                                    )}
                                </section>
                                <section className="mn_Ns_section" aria-labelledby={sec("session")}>
                                    <h3 className="mn_Ns_sec" id={sec("session")}>
                                        Session
                                    </h3>
                                    <div className="mn_Ns_list">
                                        {form.options.agents.length > 1 && (
                                            <div className="mn_Ns_row mn_Ns_field">
                                                <span className="mn_Ns_label" id={sec("agent")}>
                                                    Agent
                                                </span>
                                                <Segmented
                                                    labelId={sec("agent")}
                                                    value={agent}
                                                    locked={locked}
                                                    onChange={setAgent}
                                                    choices={(["claude", "codex"] as const)
                                                        .filter((kind) => form.options.agents.includes(kind))
                                                        .map((kind) => ({
                                                            value: kind,
                                                            label: kind === "claude" ? "Claude" : "Codex",
                                                        }))}
                                                />
                                            </div>
                                        )}
                                        {(form.options.models.length > 0 || codex) && (
                                            <div className="mn_Ns_row mn_Ns_field">
                                                <span className="mn_Ns_labelCol">
                                                    <span className="mn_Ns_label" id={sec("model")}>
                                                        Model
                                                    </span>
                                                    {codex && (
                                                        <span className="mn_Ns_hint">Codex picks its own model</span>
                                                    )}
                                                </span>
                                                <ModelPick
                                                    labelId={sec("model")}
                                                    options={form.options}
                                                    value={codex ? "" : model}
                                                    disabled={codex}
                                                    locked={locked}
                                                    onChange={(value) => {
                                                        setModel(value);
                                                        // An effort is picked for a model: a new model starts at its default.
                                                        setEffort("");
                                                    }}
                                                />
                                            </div>
                                        )}
                                        {form.options.effortOptions.length > 0 && (
                                            <div className="mn_Ns_row mn_Ns_field mn_Ns_field_wrap">
                                                <span className="mn_Ns_labelCol">
                                                    <span className="mn_Ns_label" id={sec("effort")}>
                                                        Effort
                                                    </span>
                                                    {codex && (
                                                        <span className="mn_Ns_hint">Codex picks its own effort</span>
                                                    )}
                                                </span>
                                                <Segmented
                                                    labelId={sec("effort")}
                                                    value={effort}
                                                    disabled={codex}
                                                    locked={locked}
                                                    onChange={setEffort}
                                                    choices={effortChoices}
                                                />
                                            </div>
                                        )}
                                        <div className="mn_Ns_row mn_Ns_field">
                                            <span className="mn_Ns_labelCol">
                                                <span className="mn_Ns_label" id={sec("browser")}>
                                                    Browser tools
                                                </span>
                                                {codex && (
                                                    <span className="mn_Ns_hint">Not available for Codex sessions</span>
                                                )}
                                            </span>
                                            <button
                                                type="button"
                                                className="mn_Ns_switch"
                                                role="switch"
                                                aria-checked={!codex && browser}
                                                aria-labelledby={sec("browser")}
                                                aria-disabled={locked || undefined}
                                                disabled={codex}
                                                onClick={() => {
                                                    if (!locked) setBrowser((current) => !current);
                                                }}
                                            >
                                                <span className="mn_Ns_knob" aria-hidden="true" />
                                            </button>
                                        </div>
                                    </div>
                                </section>
                            </>
                        )}
                        {!uncertain && (form || rosterUnavailable) && (
                            <section className="mn_Ns_section">
                                <label className="mn_Ns_sec" htmlFor={sec("task")}>
                                    First task (optional)
                                </label>
                                <textarea
                                    id={sec("task")}
                                    className="mn_Ns_input mn_Ns_textarea"
                                    placeholder="What should it start on?"
                                    value={task}
                                    readOnly={locked}
                                    onChange={(event) => setTask(event.target.value)}
                                />
                            </section>
                        )}
                    </div>
                    <footer className="mn_Ns_foot">
                        {error && !uncertain && (
                            <p className="mn_Ns_footError" role="alert">
                                {error}
                            </p>
                        )}
                        {form && uncertain && (
                            // The same intent again: the box answers with the session it may have made.
                            <PillButton
                                variant="filled"
                                autoFocus
                                onClick={() => {
                                    setUncertain(false);
                                    void submit();
                                }}
                            >
                                Try again
                            </PillButton>
                        )}
                        {(form || rosterUnavailable) && !uncertain && (
                            <PillButton
                                variant="filled"
                                disabled={starting || rosterUnavailable}
                                onClick={() => void submit()}
                            >
                                {starting ? "Starting…" : "Start session"}
                            </PillButton>
                        )}
                    </footer>
                </div>
            </div>
        </div>,
        document.body,
    );
}

/** A box's radio: name, state and tags, capacity. Its check or Wake sits beside it (BoxTrail). */
function BoxPick({
    box,
    index,
    selected,
    tabStop: isTabStop,
    locked,
    wake,
    onPick,
}: {
    box: PickerBox;
    index: number;
    selected: boolean;
    tabStop: boolean;
    locked: boolean;
    wake: RowWake | undefined;
    onPick: () => void;
}): React.ReactElement {
    const { row } = box;
    const up = box.device.connected;
    const capacity = capacityLine(box);
    return (
        <button
            type="button"
            role="radio"
            className="mn_Ns_row mn_Ns_pick"
            style={{ gridRow: index + 1 }}
            data-selected={selected || undefined}
            aria-checked={selected}
            aria-disabled={locked || undefined}
            tabIndex={isTabStop ? 0 : -1}
            disabled={!up}
            onClick={onPick}
        >
            <span className="mn_Ns_boxLine">
                <span className="mn_Ns_boxName">{row.name}</span>
                <span className="mn_Ns_state" data-state={row.state}>
                    {up ? "Online" : wake === "waking" ? WAKING : wake === "failed" ? WAKE_FAILED : stateWord(row)}
                </span>
                {row.nearLimit && (
                    <span className="mn_Ns_tag mn_Ns_tag_near" title={row.nearLimit.title}>
                        Near limit · {row.nearLimit.text}
                    </span>
                )}
                {row.mostSpare && (
                    <span className="mn_Ns_tag mn_Ns_tag_spare" title={row.mostSpare.title}>
                        Most spare
                    </span>
                )}
            </span>
            {capacity && <span className="mn_Ns_meta">{capacity}</span>}
        </button>
    );
}

/** Beside a box's radio: the check when picked, or Wake (and its progress) when the box is down. */
function BoxTrail({
    box,
    index,
    selected,
    wake,
    wakeable,
    onWake,
}: {
    box: PickerBox;
    index: number;
    selected: boolean;
    wake: RowWake | undefined;
    wakeable: boolean;
    onWake: () => void;
}): React.ReactElement {
    const { row } = box;
    return (
        <span className="mn_Ns_row mn_Ns_boxTrail" style={{ gridRow: index + 1 }} data-selected={selected || undefined}>
            {box.device.connected ? (
                selected && <CheckIcon className="mn_Ns_check" />
            ) : !wakeable ? null : wake === "waking" ? (
                <span className="mj_Spinner" role="status" aria-label={`Waking ${row.name}`} />
            ) : (
                <PillButton variant="outline" aria-label={wakeAction(row.name, wake === "failed")} onClick={onWake}>
                    {wake === "failed" ? "Try again" : "Wake"}
                </PillButton>
            )}
        </span>
    );
}
