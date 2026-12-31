/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { WAKING, WAKE_FAILED, wakeAction } from "./new/boxes/wake-copy";
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { type RowWake, wakeUntilAnswer } from "./box-wake";
import type { MatronJournalClient } from "./client";
import { CloseIcon } from "./icons";
import { BoxUsage } from "./new-session-ui";
import { readLastChoices, remembersLastChoices } from "./new-session";
import { formatSampleAge } from "./status";
import type { DeviceDTO, NewSessionOffer, StartOption, StartSessionPicks } from "./types";
import { useFocusTrap } from "./use-focus-trap";
import { useMinuteClock } from "./use-minute-clock";
import "./new-session-sheet.pcss";

type SheetState =
    | { step: "loading-agents" }
    | { step: "agents-error" }
    | { step: "agents"; agents: DeviceDTO[] }
    | {
          step: "folders";
          agent: DeviceDTO;
          foldersRequestId: number;
          offer?: NewSessionOffer;
          foldersError?: string;
      }
    | { step: "starting"; agent: DeviceDTO }
    | { step: "uncertain" }
    // The box's offer rides along so Retry sends the same picks, and Change options can go back
    // to the form to pick another.
    | { step: "error"; agent: DeviceDTO; message: string; offer?: NewSessionOffer };

// The sheet's own agent, model and effort picks. null = no pick: the box's default applies.
interface SheetPicks {
    agent: string | null;
    model: string | null;
    effort: string | null;
}

const NO_PICKS: SheetPicks = { agent: null, model: null, effort: null };

const EMPTY_OFFER: NewSessionOffer = {
    folders: [],
    agentOptions: [],
    defaultAgent: null,
    modelOptions: [],
    defaultModel: null,
    effortOptions: [],
    defaultEffort: null,
};

const CLAUDE_AGENT = "claude";

function offers(options: StartOption[], value: string | null): value is string {
    return value !== null && options.some((option) => option.value === value);
}

// The agent `start` names: the pick when this box offers it, else the box's default, else its
// first offer. Reads as Claude on a bridge that offers none, which is what such a bridge runs.
function selectedAgent(offer: NewSessionOffer, picks: SheetPicks): string {
    if (offers(offer.agentOptions, picks.agent)) return picks.agent;
    if (offers(offer.agentOptions, offer.defaultAgent)) return offer.defaultAgent;
    return offer.agentOptions[0]?.value ?? CLAUDE_AGENT;
}

// A pick this box doesn't list is dropped, not parked: carried to the next box it would be a
// `bad_model` (or `bad_agent`, `bad_effort`) waiting to happen.
function prunePicks(offer: NewSessionOffer, picks: SheetPicks): SheetPicks {
    return {
        agent: offers(offer.agentOptions, picks.agent) ? picks.agent : null,
        model: offers(offer.modelOptions, picks.model) ? picks.model : null,
        effort: offers(offer.effortOptions, picks.effort) ? picks.effort : null,
    };
}

function startPicks(offer: NewSessionOffer | undefined, picks: SheetPicks): StartSessionPicks {
    if (!offer) return {};
    const result: StartSessionPicks = {};
    const agent = selectedAgent(offer, picks);
    // Named whenever the box offered agents, even its default: saying what was shown beats
    // trusting the box default not to have moved since. A bridge that offered none isn't told.
    if (offer.agentOptions.length > 0) result.agent = agent;
    // Model and effort are Claude's: a Codex session takes neither, and the bridge refuses one.
    // No pick omits the key, so the box's own default (the user's, else the box's) applies.
    if (agent === CLAUDE_AGENT) {
        if (offers(offer.modelOptions, picks.model)) result.model = picks.model;
        if (offers(offer.effortOptions, picks.effort)) result.effort = picks.effort;
    }
    return result;
}

// The nil row's title: "Default (Opus)" on a box that names its default, plain "Default" else.
function defaultRowTitle(options: StartOption[], value: string | null): string {
    if (value === null) return "Default";
    return `Default (${options.find((option) => option.value === value)?.label ?? value})`;
}

// A recent folder's caption: how long since a session last started there. last_used is epoch ms;
// null is the bridge's default folder on a box that has never started one.
function folderLastUsed(lastUsed: number | null, now: number): string {
    return lastUsed === null ? "Never used" : formatSampleAge(Math.max(0, now - lastUsed));
}

function agentName(agent: DeviceDTO): string {
    return agent.name?.trim() || `Agent ${agent.device_id}`;
}

function agentStatus(agent: DeviceDTO, wake?: RowWake): string {
    if (agent.connected) return "Connected";
    if (wake === "waking") return WAKING;
    if (wake === "failed") return WAKE_FAILED;
    if (agent.last_seen_at === undefined) return "Offline · last seen unknown";
    const timestamp = agent.last_seen_at < 1_000_000_000_000 ? agent.last_seen_at * 1000 : agent.last_seen_at;
    return `Offline · last seen ${new Date(timestamp).toLocaleString()}`;
}

export function NewSessionSheet({
    client,
    onClose,
    title = "New session",
    initialModel,
    onCreated,
}: {
    client: MatronJournalClient;
    onClose: () => void;
    title?: string;
    /** A model picked up front (the Coordinator chooser's new chat); dropped on a box without it. */
    initialModel?: string;
    /** Called with the new conversation once the box created it, after it is opened. */
    onCreated?: (convoId: string) => void;
}): React.ReactElement {
    const [sheetState, setSheetState] = useState<SheetState>({ step: "loading-agents" });
    const boxStatuses = useSyncExternalStore(client.subscribe, () => client.getSnapshot().boxStatuses);
    const now = useMinuteClock();
    const [workdir, setWorkdir] = useState("");
    const [browserTools, setBrowserTools] = useState(false);
    const [picks, setPicks] = useState<SheetPicks>(() =>
        initialModel ? { ...NO_PICKS, model: initialModel } : NO_PICKS,
    );
    const [showBack, setShowBack] = useState(false);
    const sheetStateRef = useRef(sheetState);
    const agentsRef = useRef<DeviceDTO[]>([]);
    const agentsRequestIdRef = useRef(0);
    const foldersRequestIdRef = useRef(0);
    const startingRef = useRef(false);
    const mountedRef = useRef(false);
    const dismissedRef = useRef(false);
    const [rowWakes, setRowWakes] = useState<Record<number, RowWake>>({});
    const wakingRef = useRef(new Set<number>());

    const transition = useCallback((next: SheetState): void => {
        sheetStateRef.current = next;
        setSheetState(next);
    }, []);

    // Wakes an offline box from its row, without leaving the list. Each box runs its own loop,
    // so several can be woken at once; a loop carries on behind another box's folder step and
    // stops only when the sheet goes away. A box that answers turns "Connected" where it
    // stands: rows don't move under someone working down the list.
    const wake = useCallback(
        async (agent: DeviceDTO): Promise<void> => {
            const id = agent.device_id;
            if (wakingRef.current.has(id) || dismissedRef.current) return;
            wakingRef.current.add(id);
            setRowWakes((current) => ({ ...current, [id]: "waking" }));
            // Gone = the sheet closed (dismissed or unmounted): the same rule as the new look's sheet.
            const outcome = await wakeUntilAnswer(client, id, () => !mountedRef.current || dismissedRef.current);
            if (outcome === "gone") return;
            wakingRef.current.delete(id);
            if (outcome !== "up") {
                setRowWakes((current) => ({ ...current, [id]: "failed" }));
                return;
            }
            setRowWakes(({ [id]: _woken, ...rest }) => rest);
            agentsRef.current = agentsRef.current.map((candidate) =>
                candidate.device_id === id ? { ...candidate, connected: true } : candidate,
            );
            const current = sheetStateRef.current;
            if (current.step === "agents") transition({ step: "agents", agents: agentsRef.current });
        },
        [client, transition],
    );

    const loadFolders = useCallback(
        (agent: DeviceDTO, backAvailable: boolean): void => {
            const foldersRequestId = ++foldersRequestIdRef.current;
            setShowBack(backAvailable);
            transition({ step: "folders", agent, foldersRequestId });
            void client.newSessionOffer(agent.device_id).then(
                (offer) => {
                    const current = sheetStateRef.current;
                    if (
                        !mountedRef.current ||
                        dismissedRef.current ||
                        current.step !== "folders" ||
                        current.agent.device_id !== agent.device_id ||
                        current.foldersRequestId !== foldersRequestId
                    ) {
                        return;
                    }
                    const session = client.getSnapshot().session;
                    if (remembersLastChoices(session)) {
                        const last = readLastChoices(session, agent.device_id);
                        setWorkdir(offer.folders.find((folder) => folder.path === last?.folder)?.path ?? "");
                        setPicks(
                            prunePicks(offer, {
                                agent: last?.agent ?? null,
                                model: initialModel ?? last?.model ?? null,
                                effort: last?.effort ?? null,
                            }),
                        );
                    } else {
                        setPicks((current) => prunePicks(offer, current));
                    }
                    transition({ ...current, offer });
                },
                () => {
                    const current = sheetStateRef.current;
                    if (
                        !mountedRef.current ||
                        dismissedRef.current ||
                        current.step !== "folders" ||
                        current.agent.device_id !== agent.device_id ||
                        current.foldersRequestId !== foldersRequestId
                    ) {
                        return;
                    }
                    transition({ ...current, offer: EMPTY_OFFER, foldersError: "Couldn't load recent folders." });
                },
            );
        },
        [client, initialModel, transition],
    );

    const loadAgents = useCallback((): void => {
        const agentsRequestId = ++agentsRequestIdRef.current;
        transition({ step: "loading-agents" });
        void client.listAgents().then(
            (agents) => {
                if (!mountedRef.current || dismissedRef.current || agentsRequestId !== agentsRequestIdRef.current) {
                    return;
                }
                agentsRef.current = agents;
                // Only a fleet of one skips the list. One box awake among sleeping ones is the
                // usual state, and skipping to it would leave the others with no row to wake from.
                if (agents.length === 1 && agents[0].connected) {
                    loadFolders(agents[0], false);
                } else {
                    setShowBack(true);
                    transition({ step: "agents", agents });
                }
            },
            () => {
                if (mountedRef.current && !dismissedRef.current && agentsRequestId === agentsRequestIdRef.current) {
                    transition({ step: "agents-error" });
                }
            },
        );
    }, [client, loadFolders, transition]);

    useEffect(() => {
        mountedRef.current = true;
        loadAgents();
        return () => {
            mountedRef.current = false;
        };
    }, [loadAgents]);

    const dismiss = (): void => {
        dismissedRef.current = true;
        onClose();
    };

    const start = async (agent: DeviceDTO, path = workdir, browser = browserTools): Promise<void> => {
        if (startingRef.current || dismissedRef.current) return;
        const current = sheetStateRef.current;
        const offer =
            (current.step === "folders" || current.step === "error") && current.agent.device_id === agent.device_id
                ? current.offer
                : undefined;
        startingRef.current = true;
        transition({ step: "starting", agent });
        const outcome = await client.startSessionRpc(agent.device_id, path, browser, startPicks(offer, picks));
        if (!mountedRef.current || dismissedRef.current) return;
        if (outcome.kind === "created") {
            dismissedRef.current = true;
            onClose();
            void client.selectConversation(outcome.convoId, { fromRpcCreate: true });
            onCreated?.(outcome.convoId);
            return;
        }
        if (outcome.kind === "uncertain") {
            transition({ step: "uncertain" });
            return;
        }
        startingRef.current = false;
        transition({ step: "error", agent, message: outcome.message, offer });
    };

    const folderState = sheetState.step === "folders" ? sheetState : undefined;
    const offer = folderState?.offer;
    const agentPick = offer ? selectedAgent(offer, picks) : CLAUDE_AGENT;
    // One choice is no choice: the switch shows only with a second agent to switch to. The model
    // and effort pickers hide for a box that offers none (an older bridge, or one whose default
    // agent is Codex) and while Codex is picked.
    const agentSwitchVisible = (offer?.agentOptions.length ?? 0) > 1;
    const modelPickerVisible = offer !== undefined && offer.modelOptions.length > 0 && agentPick === CLAUDE_AGENT;
    const effortPickerVisible = offer !== undefined && offer.effortOptions.length > 0 && agentPick === CLAUDE_AGENT;

    const trapRef = useRef<HTMLDivElement>(null);
    useFocusTrap(trapRef);
    return (
        <div
            ref={trapRef}
            className="mj_UploadConfirm_scrim"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mj-new-session-title"
        >
            <div className="mj_UploadConfirm mj_NewSessionSheet">
                <div className="mj_NewSessionSheet_head">
                    <h2 className="mj_UploadConfirm_title" id="mj-new-session-title">
                        {title}
                    </h2>
                    <button type="button" className="mj_NewSessionSheet_close" aria-label="Close" onClick={dismiss}>
                        <CloseIcon width="16" height="16" strokeWidth="2" />
                    </button>
                </div>

                {sheetState.step === "loading-agents" && (
                    <div role="status">
                        <span className="mj_Spinner" aria-hidden="true" /> Loading agents…
                    </div>
                )}

                {sheetState.step === "agents-error" && (
                    <>
                        <p className="mj_UploadConfirm_error">Couldn't load agents.</p>
                        <div className="mj_UploadConfirm_actions">
                            <button type="button" className="mj_UploadConfirm_send" onClick={loadAgents}>
                                Retry
                            </button>
                        </div>
                    </>
                )}

                {sheetState.step === "agents" && (
                    <>
                        {sheetState.agents.length === 0 ? (
                            <p>No agents connected — start the bridge on your box.</p>
                        ) : (
                            <div role="list" aria-label="Agents">
                                {sheetState.agents.map((agent) => {
                                    const rowWake = agent.connected ? undefined : rowWakes[agent.device_id];
                                    return (
                                        <div
                                            key={agent.device_id}
                                            role="listitem"
                                            className="mj_NewSessionSheet_agentRow"
                                        >
                                            <button
                                                type="button"
                                                className="mj_NewSessionSheet_agent"
                                                disabled={!agent.connected}
                                                onClick={() => loadFolders(agent, true)}
                                            >
                                                <strong>{agentName(agent)}</strong>
                                                <span role={rowWake ? "status" : undefined}>
                                                    {agentStatus(agent, rowWake)}
                                                </span>
                                                <BoxUsage status={boxStatuses[agent.device_id]} now={now} />
                                            </button>
                                            {rowWake === "waking" ? (
                                                <span
                                                    className="mj_Spinner mj_NewSessionSheet_waking"
                                                    aria-hidden="true"
                                                />
                                            ) : (
                                                !agent.connected && (
                                                    <button
                                                        type="button"
                                                        className="mj_NewSessionSheet_wake"
                                                        aria-label={wakeAction(agentName(agent), rowWake === "failed")}
                                                        onClick={() => void wake(agent)}
                                                    >
                                                        {rowWake === "failed" ? "Try again" : "Wake"}
                                                    </button>
                                                )
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </>
                )}

                {folderState && (
                    <>
                        <p>Start on {agentName(folderState.agent)}</p>
                        <BoxUsage status={boxStatuses[folderState.agent.device_id]} now={now} />
                        {offer === undefined ? (
                            <div role="status">
                                <span className="mj_Spinner" aria-hidden="true" /> Loading recent folders…
                            </div>
                        ) : (
                            offer.folders.length > 0 && (
                                <div role="list" aria-label="Recent folders">
                                    {offer.folders.map((folder) => (
                                        <button
                                            key={folder.path}
                                            type="button"
                                            role="listitem"
                                            className="mj_NewSessionSheet_folder"
                                            onClick={() => {
                                                setWorkdir(folder.path);
                                                void start(folderState.agent, folder.path, browserTools);
                                            }}
                                        >
                                            <span className="mj_NewSessionSheet_folderPath">{folder.path}</span>
                                            <span className="mj_NewSessionSheet_folderUsed">
                                                {folderLastUsed(folder.last_used, now)}
                                            </span>
                                        </button>
                                    ))}
                                </div>
                            )
                        )}
                        {folderState.foldersError && (
                            <p className="mj_UploadConfirm_error">{folderState.foldersError}</p>
                        )}
                        <label htmlFor="mj-new-session-workdir">Folder path</label>
                        <input
                            id="mj-new-session-workdir"
                            type="text"
                            value={workdir}
                            onChange={(event) => setWorkdir(event.target.value)}
                            placeholder="Agent default"
                        />
                        {offer && agentSwitchVisible && (
                            <div
                                className="mj_TrackerSegment mj_NewSessionSheet_agentSwitch"
                                role="group"
                                aria-label="Agent"
                            >
                                {offer.agentOptions.map((option) => (
                                    <button
                                        key={option.value}
                                        type="button"
                                        aria-pressed={agentPick === option.value}
                                        onClick={() => setPicks((current) => ({ ...current, agent: option.value }))}
                                    >
                                        {option.label}
                                    </button>
                                ))}
                            </div>
                        )}
                        {offer && (modelPickerVisible || effortPickerVisible) && (
                            <div className="mj_NewSessionSheet_picks">
                                {modelPickerVisible && (
                                    <div className="mj_NewSessionSheet_pick">
                                        <label htmlFor="mj-new-session-model">Model</label>
                                        <select
                                            id="mj-new-session-model"
                                            value={picks.model ?? ""}
                                            onChange={(event) =>
                                                setPicks((current) => ({
                                                    ...current,
                                                    model: event.target.value || null,
                                                }))
                                            }
                                        >
                                            <option value="">
                                                {defaultRowTitle(offer.modelOptions, offer.defaultModel)}
                                            </option>
                                            {offer.modelOptions.map((option) => (
                                                <option key={option.value} value={option.value}>
                                                    {option.label}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                )}
                                {effortPickerVisible && (
                                    <div className="mj_NewSessionSheet_pick">
                                        <label htmlFor="mj-new-session-effort">Effort</label>
                                        <select
                                            id="mj-new-session-effort"
                                            value={picks.effort ?? ""}
                                            onChange={(event) =>
                                                setPicks((current) => ({
                                                    ...current,
                                                    effort: event.target.value || null,
                                                }))
                                            }
                                        >
                                            <option value="">
                                                {defaultRowTitle(offer.effortOptions, offer.defaultEffort)}
                                            </option>
                                            {offer.effortOptions.map((option) => (
                                                <option key={option.value} value={option.value}>
                                                    {option.label}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                )}
                            </div>
                        )}
                        <label>
                            <input
                                type="checkbox"
                                checked={browserTools}
                                onChange={(event) => setBrowserTools(event.target.checked)}
                            />{" "}
                            Browser tools
                        </label>
                        <div className="mj_UploadConfirm_actions">
                            {showBack && (
                                <button
                                    type="button"
                                    onClick={() => transition({ step: "agents", agents: agentsRef.current })}
                                >
                                    Back
                                </button>
                            )}
                            <button
                                type="button"
                                className="mj_UploadConfirm_send"
                                onClick={() => void start(folderState.agent)}
                            >
                                Start
                            </button>
                        </div>
                    </>
                )}

                {sheetState.step === "starting" && (
                    <div role="status">
                        <span className="mj_Spinner" aria-hidden="true" /> Starting session…
                    </div>
                )}

                {sheetState.step === "uncertain" && (
                    <>
                        <p>The session may have started. Check your conversations before trying again.</p>
                        <div className="mj_UploadConfirm_actions">
                            <button type="button" onClick={dismiss}>
                                Close
                            </button>
                        </div>
                    </>
                )}

                {sheetState.step === "error" && (
                    <>
                        <p className="mj_UploadConfirm_error">{sheetState.message}</p>
                        <div className="mj_UploadConfirm_actions">
                            {sheetState.offer && (
                                <button
                                    type="button"
                                    onClick={() =>
                                        transition({
                                            step: "folders",
                                            agent: sheetState.agent,
                                            foldersRequestId: foldersRequestIdRef.current,
                                            offer: sheetState.offer,
                                        })
                                    }
                                >
                                    Change options
                                </button>
                            )}
                            <button
                                type="button"
                                className="mj_UploadConfirm_send"
                                onClick={() => void start(sheetState.agent)}
                            >
                                Retry
                            </button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
