/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { PillButton, Sheet } from "../new/primitives/primitives";
import { PrototypeIcon } from "../new/prototype-icon";
import { readSecret, sendSecret, type SecretDetails, type SecretFailure } from "./secret-request-client";
import "./secret-entry.pcss";

const connectionError = "Couldn't reach the box that asked. Check your connection and try again.";
const errors = {
    answered: "This secret has already been sent, on this or another device.",
    expired: "This request has expired. Ask the agent to request it again.",
    toolarge: "That value is too big to send. Give the agent a file path instead.",
    retry: connectionError,
    "open-retry": connectionError,
    legacy: "This box can't take secrets from the app yet. Open the request in the browser instead.",
    redirect: "The box answered with a redirect, so nothing was sent. Open the request in the browser instead.",
};

type Phase = SecretFailure | "opening" | "ready" | "sending" | "sent" | "open-retry";

function expiryText(remaining: number): string {
    if (remaining <= 60_000) return "less than a minute";
    const minutes = Math.ceil(remaining / 60_000);
    const [count, unit] = minutes >= 60 ? [Math.ceil(minutes / 60), "hour"] : [minutes, "minute"];
    return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

export interface SecretEntryProps {
    href: string;
    host: string;
    finishOpening: (open?: boolean) => void;
    onClose: () => void;
}

export default function SecretEntrySheet({ href, host, finishOpening, onClose }: SecretEntryProps): React.ReactElement {
    const formId = useId();
    const [phase, setPhase] = useState<Phase>("opening");
    const [openAttempt, setOpenAttempt] = useState(0);
    const [details, setDetails] = useState<SecretDetails>();
    const [filled, setFilled] = useState(false);
    const field = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
    const send = useRef<AbortController | null>(null);
    const title = useRef<HTMLHeadingElement>(null);
    const [, setClock] = useState(0);

    function clearField(): void {
        if (field.current) field.current.value = "";
    }

    function clear(): void {
        clearField();
        setFilled(false);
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
            // A failed CORS preflight and an unreachable viewer both surface as a fetch error.
            // Keep the existing browser fallback for that indistinguishable case.
            finishOpening(result === "fallback");
            if (typeof result === "object") {
                if (result.multiline && !CSS.supports("-webkit-text-security", "disc")) {
                    setPhase("legacy");
                    return;
                }
                setDetails(result);
                setPhase("ready");
            } else {
                setPhase(result === "retry" || result === "fallback" ? "open-retry" : result);
            }
        });
        return () => {
            clearField();
            opening.abort();
            send.current?.abort();
            window.removeEventListener("pagehide", forget);
            document.removeEventListener("visibilitychange", onVisibility);
        };
    }, [href, finishOpening, openAttempt]);

    const sending = phase === "sending";
    const editable = !!details && (phase === "ready" || phase === "retry" || phase === "toolarge");
    const form = editable || sending;
    const terminal = phase === "sent" || phase === "answered" || phase === "expired";
    const error = phase.startsWith("HTTP ")
        ? `The box answered with an error (${phase}).`
        : errors[phase as keyof typeof errors];

    const expiresAt = details?.expiresAt;
    const remaining = expiresAt === undefined ? 0 : expiresAt - Date.now();

    useLayoutEffect(() => {
        (editable ? field.current : title.current)?.focus({ preventScroll: true });
    }, [editable, phase]);

    useEffect(() => {
        if (!editable || expiresAt === undefined) return;
        const check = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        const update = (): void => {
            const left = expiresAt - Date.now();
            if (left > 0) {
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
        setPhase("sending");
        let result: Phase = "retry";
        const latest = phase === "retry" ? await readSecret(href, attempt.signal) : details;
        if (attempt.signal.aborted) return;
        if (typeof latest === "object") {
            if (field.current?.value && !document.hidden) {
                result = await sendSecret(href, latest.token, field.current.value, attempt.signal);
            }
        } else if (latest !== "fallback") {
            result = latest;
        }
        if (attempt.signal.aborted) return;
        send.current = null;
        if (result !== "retry" && result !== "toolarge") clear();
        if (result === "fallback") window.open(href, "_blank", "noopener,noreferrer");
        setPhase(result === "fallback" ? "open-retry" : result);
    }

    function close(): void {
        if (send.current) return;
        clear();
        onClose();
    }

    const fieldProps = {
        className: "mn_SecretEntry_field",
        disabled: sending,
        autoComplete: "off",
        autoCapitalize: "none",
        autoCorrect: "off",
        spellCheck: false,
        onChange: () => setFilled(!!field.current?.value),
    };
    const spinner = <span className="mj_Spinner mn_SecretEntry_spin" aria-hidden="true" />;

    return (
        <Sheet
            className="mn_SecretEntry_sheet"
            title={(form || phase === "sent" ? details?.label : undefined) || "Secret"}
            titleRef={title}
            closeLabel={terminal ? "Close" : "Cancel"}
            busy={sending}
            onClose={close}
            footer={
                details && form ? (
                    <>
                        {error && (
                            <p className="mn_SecretEntry_line mn_SecretEntry_error" role="alert">
                                <PrototypeIcon name="alert" />
                                <span>{error}</span>
                            </p>
                        )}
                        <PillButton form={formId} type="submit" disabled={!editable || !filled}>
                            {sending ? <>{spinner}Sending…</> : "Send"}
                        </PillButton>
                    </>
                ) : (
                    <></>
                )
            }
        >
            {phase === "opening" && (
                <p className="mn_SecretEntry_line" role="status">
                    {spinner}Opening the request…
                </p>
            )}
            {phase === "sent" && (
                <p className="mn_SecretEntry_line mn_SecretEntry_sent" role="status">
                    <PrototypeIcon name="check" />
                    <span>Sent securely to {host}.</span>
                </p>
            )}
            {details && form && (
                <form id={formId} className="mn_SecretEntry" onSubmit={(event) => void submit(event)}>
                    <p className="mn_SecretEntry_line mn_SecretEntry_host">
                        <PrototypeIcon name="shield" />
                        <span>
                            Goes straight to <strong>{host}</strong>, the box that asked. It never passes through chat
                            or the tracker, and the app keeps no copy.
                        </span>
                    </p>
                    {details.context && (
                        <div className="mn_SecretEntry_explanation">
                            <p>Agent’s explanation (not checked by the bridge)</p>
                            <p>{details.context}</p>
                        </div>
                    )}
                    {details.multiline ? (
                        <textarea
                            {...fieldProps}
                            ref={field as React.Ref<HTMLTextAreaElement>}
                            aria-label="Secret value"
                            rows={7}
                        />
                    ) : (
                        <input
                            {...fieldProps}
                            ref={field as React.Ref<HTMLInputElement>}
                            type="password"
                            enterKeyHint="send"
                            aria-label="Paste or type the secret"
                            placeholder="Paste or type the secret"
                        />
                    )}
                    {filled && (
                        <PillButton
                            className="mn_SecretEntry_clear"
                            variant="outline"
                            disabled={sending}
                            onClick={() => {
                                clear();
                                field.current?.focus({ preventScroll: true });
                            }}
                        >
                            Clear
                        </PillButton>
                    )}
                    {expiresAt !== undefined && (
                        <p className="mn_SecretEntry_expiry">
                            {remaining > 0 && `Expires in ${expiryText(remaining)}. `}Only the first answer counts.
                        </p>
                    )}
                    <a
                        className="mn_SecretEntry_browser"
                        href={sending ? undefined : href}
                        role={sending ? "link" : undefined}
                        aria-disabled={sending || undefined}
                        target="_blank"
                        rel="noreferrer noopener"
                        onClick={() => setTimeout(close)}
                    >
                        Open in browser instead
                    </a>
                </form>
            )}
            {!form && error && (
                <>
                    <p
                        className={terminal ? "mn_SecretEntry_line" : "mn_SecretEntry_line mn_SecretEntry_error"}
                        role="alert"
                    >
                        <PrototypeIcon name={terminal ? "x" : "alert"} />
                        <span>{error}</span>
                    </p>
                    {!terminal && (
                        <div className="mn_SecretActions">
                            <PillButton
                                onClick={() => {
                                    setDetails(undefined);
                                    setPhase("opening");
                                    setOpenAttempt(openAttempt + 1);
                                }}
                            >
                                Try again
                            </PillButton>
                            <a
                                className="mn_PillButton mn_PillButton_outline"
                                href={href}
                                target="_blank"
                                rel="noreferrer noopener"
                                onClick={() => setTimeout(close)}
                            >
                                Open in browser
                            </a>
                        </div>
                    )}
                </>
            )}
        </Sheet>
    );
}
