/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { PillButton, Sheet } from "../new/primitives/primitives";
import { readSecret, sendSecret, type SecretDetails, type SecretFailure } from "./secret-request-client";
import "./secret-entry.pcss";

const errors = {
    answered: "This secret has already been sent, on this or another device.",
    expired: "This request has expired. Ask the agent to request it again.",
    toolarge: "That value is too big to send. Give the agent a file path instead.",
    retry: "Couldn't reach the box that asked. Check your connection and try again.",
};

type Phase = SecretFailure | "opening" | "ready" | "sending" | "sent";

function expiryText(remaining: number): string {
    if (remaining <= 60_000) return "less than a minute";
    const minutes = Math.ceil(remaining / 60_000);
    const [count, unit] = minutes >= 60 ? [Math.ceil(minutes / 60), "hour"] : [minutes, "minute"];
    return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

export interface SecretEntryProps {
    href: string;
    host: string;
    onClose: () => void;
}

export default function SecretEntrySheet({ href, host, onClose }: SecretEntryProps): React.ReactElement {
    const formId = useId();
    const [phase, setPhase] = useState<Phase>("opening");
    const [openingAttempt, setOpeningAttempt] = useState(0);
    const [details, setDetails] = useState<SecretDetails>();
    const [filled, setFilled] = useState(false);
    const [pasteHint, setPasteHint] = useState(false);
    const field = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
    const send = useRef<AbortController | null>(null);
    const status = useRef<HTMLSpanElement>(null);
    const [, setClock] = useState(0);

    function clearField(): void {
        if (field.current) field.current.value = "";
    }

    function clear(): void {
        clearField();
        setFilled(false);
        setPasteHint(false);
    }

    useLayoutEffect(() => {
        const opening = new AbortController();
        const forget = (): void => {
            clear();
            if (send.current) {
                send.current.abort();
                send.current = null;
                setPhase("retry");
            }
        };
        const onVisibility = (): void => {
            if (document.hidden) forget();
        };
        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("pagehide", forget);
        void readSecret(href, opening.signal).then((result) => {
            if (opening.signal.aborted) return;
            if (typeof result === "object") {
                if (!result.multiline || CSS.supports("-webkit-text-security", "disc")) {
                    setDetails(result);
                    setPhase("ready");
                } else {
                    setPhase("fallback");
                }
            } else if (result === "answered" || result === "expired" || result === "legacy") {
                setPhase(result);
            } else {
                setPhase("retry");
            }
        });
        return () => {
            clearField();
            opening.abort();
            send.current?.abort();
            window.removeEventListener("pagehide", forget);
            document.removeEventListener("visibilitychange", onVisibility);
        };
    }, [href, openingAttempt]);

    const sending = phase === "sending";
    const editable = !!details && (phase === "ready" || phase === "retry" || phase === "toolarge");
    const finished = phase === "sent" || phase === "answered" || phase === "expired";
    const terminal = finished || phase === "fallback" || phase === "legacy";

    const expiresAt = details?.expiresAt;
    const remaining = expiresAt === undefined ? 0 : expiresAt - Date.now();

    useLayoutEffect(() => {
        if (sending) status.current?.focus();
        else if (editable) field.current?.focus();
    }, [sending, editable, phase]);

    useEffect(() => {
        if (!editable || expiresAt === undefined) return;
        const check = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        const update = (): void => {
            const left = expiresAt - Date.now();
            if (left > 0) {
                // Pick the next point at which the rounded number of minutes can change.
                timer = setTimeout(
                    () => {
                        setClock(Date.now());
                        update();
                    },
                    Math.min(left, (left % 60_000 || 60_000) + 1),
                );
            } else {
                void readSecret(href, check.signal).then((result) => {
                    if (!check.signal.aborted && !send.current && (result === "answered" || result === "expired")) {
                        clear();
                        setPhase(result);
                    }
                });
            }
        };
        update();
        return () => {
            clearTimeout(timer);
            check.abort();
        };
    }, [editable, expiresAt, href]);

    async function submit(event: React.FormEvent): Promise<void> {
        event.preventDefault();
        if (!editable || !details || !field.current?.value || send.current) return;
        const attempt = new AbortController();
        send.current = attempt;
        setPasteHint(false);
        setPhase("sending");
        let result: Phase = "retry";
        const latest = phase === "retry" ? await readSecret(href, attempt.signal) : details;
        if (attempt.signal.aborted) return;
        if (latest === "answered" || latest === "expired") {
            result = latest;
        } else if (typeof latest === "object" && field.current?.value && !document.hidden) {
            result = await sendSecret(href, latest.token, field.current.value, attempt.signal);
        }
        if (attempt.signal.aborted) return;
        send.current = null;
        if (result === "sent" || result === "expired" || result === "answered" || result === "fallback") clear();
        setPhase(result);
    }

    function close(): void {
        if (send.current) return;
        clear();
        onClose();
    }

    const fieldProps = {
        className: "mn_SecretEntry_field",
        ref: (node: HTMLInputElement | HTMLTextAreaElement | null) => {
            field.current = node;
        },
        disabled: sending,
        autoFocus: true,
        autoComplete: "off",
        autoCapitalize: "none",
        autoCorrect: "off",
        spellCheck: false,
        onChange: () => setFilled(!!field.current?.value),
    };

    return (
        <Sheet
            title={details?.label || "Secret"}
            busy={sending}
            onClose={close}
            footer={
                <>
                    {!sending && !finished && (
                        <a
                            className="mn_SecretEntry_browser"
                            href={href}
                            target="_blank"
                            rel="noreferrer noopener"
                            onClick={close}
                        >
                            Open in browser instead
                        </a>
                    )}
                    {terminal ? (
                        <PillButton autoFocus onClick={close}>
                            Close
                        </PillButton>
                    ) : (
                        <>
                            <PillButton variant="outline" onClick={close} disabled={sending}>
                                Cancel
                            </PillButton>
                            {phase === "retry" && !details && (
                                <PillButton
                                    autoFocus
                                    onClick={() => {
                                        setPhase("opening");
                                        setOpeningAttempt((attempt) => attempt + 1);
                                    }}
                                >
                                    Try again
                                </PillButton>
                            )}
                            {details && (
                                <PillButton form={formId} type="submit" disabled={!editable || !filled}>
                                    {sending ? (
                                        <>
                                            <span className="mj_Spinner" aria-hidden="true" /> Sending…
                                        </>
                                    ) : (
                                        "Send"
                                    )}
                                </PillButton>
                            )}
                        </>
                    )}
                </>
            }
        >
            {phase === "opening" && (
                <p role="status">
                    <span className="mj_Spinner" aria-hidden="true" /> Opening the request…
                </p>
            )}
            {phase === "legacy" && <p role="status">This box can't take secrets from the app yet.</p>}
            {phase === "fallback" && (
                <p role="alert">Couldn't complete the request in the app. You can continue in the browser.</p>
            )}
            {sending && <span ref={status} role="status" tabIndex={-1} aria-label="Sending…" />}
            {phase === "sent" && <p role="status">Sent securely to {host}.</p>}
            {details && !terminal && (
                <form id={formId} className="mn_SecretEntry" onSubmit={(event) => void submit(event)}>
                    <p>
                        Goes straight to <strong>{host}</strong>, the box that asked. It never passes through chat or
                        the tracker, and the app keeps no copy.
                    </p>
                    {details.context && (
                        <div>
                            <strong>Agent’s explanation (not checked by the bridge)</strong>
                            <p>{details.context}</p>
                        </div>
                    )}
                    {details.expiresAt !== undefined && (
                        <p>{remaining > 0 && `Expires in ${expiryText(remaining)}. `}Only the first answer counts.</p>
                    )}
                    {details.multiline ? (
                        <textarea {...fieldProps} aria-label="Secret value" rows={6} />
                    ) : (
                        <input
                            {...fieldProps}
                            type="password"
                            aria-label="Paste or type the secret"
                            placeholder="Paste or type the secret"
                        />
                    )}
                    <div className="mn_SecretEntry_actions">
                        <PillButton
                            variant="outline"
                            disabled={sending}
                            onClick={() => {
                                field.current?.focus();
                                setPasteHint(true);
                            }}
                        >
                            Paste
                        </PillButton>
                        {filled && (
                            <PillButton
                                variant="outline"
                                disabled={sending}
                                onClick={() => {
                                    clear();
                                    field.current?.focus();
                                }}
                            >
                                Clear
                            </PillButton>
                        )}
                    </div>
                    {pasteHint && <p role="status">Use your keyboard or the field’s Paste menu.</p>}
                </form>
            )}
            {phase in errors && <p role="alert">{errors[phase as keyof typeof errors]}</p>}
        </Sheet>
    );
}
