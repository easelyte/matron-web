/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { agentKindName, YOUR_AGENT } from "../../agent-name";
import React, { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MatronJournalClient } from "../../client";
import { CloseIcon } from "../../icons";
import type { BoxStatus, Conversation, SessionStatus, SessionStatusOption } from "../../types";
import { useFocusTrap } from "../../use-focus-trap";
import { readCodexAccount } from "../boxes/model";
import { PrototypeIcon } from "../prototype-icon";
import { PillButton } from "../primitives/primitives";
import { UsagePanel } from "./ChatScreen";
import { agentName } from "./screen-model";
import "./session-status-sheet.pcss";

export interface SessionStatusSheetProps {
    client: MatronJournalClient;
    conversation: Conversation;
    status?: SessionStatus;
    boxStatus?: BoxStatus;
    boxStatuses?: Record<number, BoxStatus>;
    boxName?: string;
    meters: NonNullable<SessionStatus["limits"]>;
    now: number;
    onCompact?: () => void;
    fallbackOpenerRef?: React.RefObject<HTMLElement | null>;
    onClose: () => void;
}

/** The modal is portalled above the chat and its phone chrome, not inside a header popover. */
export function SessionStatusSheet({
    client,
    conversation,
    status,
    boxStatus,
    boxStatuses,
    boxName,
    meters,
    now,
    onCompact,
    fallbackOpenerRef,
    onClose,
}: SessionStatusSheetProps): React.ReactElement {
    const scrim = useRef<HTMLDivElement>(null);
    useFocusTrap(scrim, fallbackOpenerRef);
    const [picking, setPicking] = useState(false);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const [picks, setPicks] = useState<{ model?: string; effort?: string }>({});
    const codex = conversation.agent_kind === "codex";
    const provider = agentKindName(conversation.agent_kind);
    // Claude's subscription tier is not in the session/box contract. Never guess a plan.
    const plan = codex ? readCodexAccount(boxStatus?.codex_account)?.plan : undefined;
    const account = plan ? provider + " " + plan[0].toUpperCase() + plan.slice(1) : provider;
    const model = status?.model
        ? (status.model_options?.find((option) => option.value === status.model)?.label ??
          (codex ? status.model : agentName(status.model, status.model)))
        : "Not reported";
    const effort = status?.effort ?? "Not reported";
    useLayoutEffect(() => {
        scrim.current?.querySelector<HTMLButtonElement>('[aria-label="Close"]')?.focus({ preventScroll: true });
    }, [picking]);
    const row = (label: string, value: string): React.ReactElement => (
        <button
            type="button"
            className="mn_SessionStatusRow"
            aria-label={`${label}: ${value}. Change model and effort`}
            onClick={() => setPicking(true)}
        >
            <span>{label}</span>
            <span>{value}</span>
            <PrototypeIcon name="chevR" />
        </button>
    );
    // Use the same bridge-owned offers and slash commands as the composer. Do not invent options.
    const choices = (
        label: string,
        command: "model" | "effort",
        options: SessionStatusOption[] | undefined,
        current: string | null | undefined,
    ) => (
        <section className="mn_SessionStatusChoices" aria-label={label}>
            <b>{label}</b>
            {options?.length ? (
                options.map((option) => (
                    <button
                        type="button"
                        key={option.value}
                        aria-pressed={option.value === (picks[command] ?? current)}
                        disabled={busy}
                        onClick={() =>
                            setPicks((previous) => ({
                                ...previous,
                                [command]: option.value === current ? undefined : option.value,
                            }))
                        }
                    >
                        {option.label ?? option.value}
                    </button>
                ))
            ) : (
                <span>No choices reported by this session.</span>
            )}
        </section>
    );
    const apply = async (): Promise<void> => {
        setBusy(true);
        setFailed(false);
        for (const command of ["model", "effort"] as const) {
            const value = picks[command];
            if (!value) continue;
            const sent = await client.sendMessage(`/${command} ${value}`, conversation.id).catch(() => false);
            if (!sent) {
                setBusy(false);
                setFailed(true);
                return;
            }
            // If a later command fails, do not resend one that was already queued.
            setPicks((previous) => ({ ...previous, [command]: undefined }));
        }
        onClose();
    };
    return createPortal(
        <div
            ref={scrim}
            data-look="new"
            className="mn_Sheet_scrim mn_SessionStatusScrim"
            role="dialog"
            aria-modal="true"
            aria-label={picking ? "Model and effort" : "Session status"}
            onKeyDown={(event) => {
                if (event.key === "Escape") {
                    event.stopPropagation();
                    if (!busy) onClose();
                }
            }}
            onClick={(event) => {
                if (event.target === event.currentTarget && !busy) onClose();
            }}
        >
            <div className="mn_UsagePopover mn_SessionStatusSheet">
                {picking ? (
                    <>
                        <div className="mn_UsagePanel_grab" aria-hidden="true" />
                        <div className="mn_UsagePanel_sheetHead">
                            <b>Model and effort</b>
                            <button
                                type="button"
                                className="mn_UsagePanel_close"
                                aria-label="Close"
                                disabled={busy}
                                onClick={onClose}
                            >
                                <CloseIcon aria-hidden />
                            </button>
                        </div>
                        <div className="mn_UsagePanel_body">
                            <span>
                                {provider === YOUR_AGENT ? provider : `Agent · ${provider}`} (fixed for this session)
                            </span>
                            {choices("Model", "model", status?.model_options, status?.model)}
                            {choices("Effort", "effort", status?.effort_levels, status?.effort)}
                            {failed && <p role="alert">Could not send the command. Try again.</p>}
                        </div>
                        <footer className="mn_Sheet_footer">
                            <PillButton variant="outline" disabled={busy} onClick={onClose}>
                                Cancel
                            </PillButton>
                            <PillButton disabled={busy || !(picks.model || picks.effort)} onClick={() => void apply()}>
                                Apply
                            </PillButton>
                        </footer>
                    </>
                ) : (
                    <UsagePanel
                        meters={meters}
                        boxStatus={boxStatus}
                        boxStatuses={boxStatuses}
                        boxId={conversation.agent_device_id ?? -1}
                        agentKind={conversation.agent_kind}
                        boxName={boxName}
                        account={account}
                        now={now}
                        onCompact={
                            onCompact &&
                            (() => {
                                onCompact();
                                onClose();
                            })
                        }
                        onClose={onClose}
                        before={
                            <div className="mn_SessionStatusRows">
                                {row("Model", model)}
                                {row("Effort", effort)}
                            </div>
                        }
                    />
                )}
            </div>
        </div>,
        document.body,
    );
}
