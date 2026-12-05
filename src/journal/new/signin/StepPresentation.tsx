/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { PrototypeIcon } from "../prototype-icon";
import { copyText } from "../../clipboard";
import type { TwoFactorSetup } from "../../types";
import type { StepPresentation as Presentation } from "./step-context";

export const StepTitleContext = createContext<(title: string | undefined) => void>(() => undefined);

function Title({ children }: { children: string }): null {
    const setTitle = useContext(StepTitleContext);
    useLayoutEffect(() => {
        setTitle(children);
        return () => setTitle(undefined);
    }, [children, setTitle]);
    return null;
}

function Message({ icon, children }: { icon: "mail" | "check" | "alert"; children: ReactNode }): React.ReactElement {
    return (
        <div className="mn_SignIn_message" role={icon === "alert" ? "alert" : "status"}>
            <PrototypeIcon name={icon} className="mn_SignIn_messageIcon" />
            <p>{children}</p>
        </div>
    );
}

function CopyButton({
    text,
    label,
    action,
    className,
}: {
    text: string;
    label: string;
    action: string;
    className?: string;
}): React.ReactElement {
    const [copied, setCopied] = useState(false);
    const [failed, setFailed] = useState(false);
    return (
        <>
            <button
                type="button"
                className={className}
                data-action={action}
                onClick={(event) => {
                    const button = event.currentTarget;
                    void copyText(text).then((ok) => {
                        setCopied(ok);
                        setFailed(!ok);
                        // The clipboard fallback selects a temporary field; return keyboard focus.
                        if (document.activeElement === document.body) button.focus();
                    });
                }}
            >
                {copied ? "Copied" : label}
            </button>
            <span className="mn_SignIn_copyStatus" role="status">
                {copied ? "Copied" : ""}
            </span>
            {failed && (
                <span className="mn_SignIn_copyStatus" role="alert">
                    Couldn't copy.
                </span>
            )}
        </>
    );
}

function Setup({ setup, qr }: { setup: TwoFactorSetup; qr: ReactNode }): React.ReactElement {
    const [manual, setManual] = useState(false);
    return (
        <div className="mn_SignIn_setup">
            {!manual && qr}
            <p className="mn_SignIn_setupHint">
                {manual ? "Type in the key." : "Scan this with your authenticator app."} It shows up as{" "}
                <strong>{setup.issuer}</strong> ({setup.account}).
            </p>
            {manual && (
                <>
                    <code className="mn_SignIn_key" data-two-factor-secret>
                        {setup.secret.replace(/(.{4})(?=.)/g, "$1 ")}
                    </code>
                    <CopyButton
                        text={setup.secret}
                        label="Copy key"
                        action="copy-secret"
                        className="mn_SignIn_secondary"
                    />
                </>
            )}
            <button
                type="button"
                className="mn_SignIn_secondary"
                onClick={() => {
                    setManual(!manual);
                }}
            >
                {manual ? "Show QR code" : "Enter key manually"}
            </button>
            <a className="mn_SignIn_plain" href={setup.otpauth_uri} data-action="open-authenticator">
                Open in authenticator app
            </a>
        </div>
    );
}

export const stepPresentation: Presentation = { Title, Message, Setup, CopyButton };
