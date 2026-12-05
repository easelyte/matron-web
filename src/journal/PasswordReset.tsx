/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Password reset by email (journal docs/protocol.md "Password reset by email").
 *
 * - ForgotPasswordForm is the sign-in screen's "Forgot password?" step, offered only when the
 *   server typed there says it can send mail. It asks for a username or email address and always
 *   gives the same answer, so it never says whether an account exists.
 * - ResetPasswordPage is /app/reset-password#token=…, the link in that mail. It works signed out,
 *   and signed in: the journal signs out every browser and app of the account, so this one signs
 *   itself out too when it was signed in to the same journal.
 *
 * Both load in their own chunk (deferred-ui.tsx); reading the link and asking whether the server
 * sends mail stay in the first download (reset-link.ts).
 */

import React, { useContext, useState } from "react";

import { JournalApiError } from "./api";
import { newPasswordProblem } from "./password-rules";
import { errorMessage, type MatronJournalClient } from "./client";
import { NewSignInScreen, RESET_TITLE } from "./deferred-ui";
import { useLook } from "./look";
import { SignInStepContext } from "./new/signin/step-context";
import type { SignInView } from "./new/signin/types";

const ignore = (): void => undefined;

export { FORGOT_CHECK_DEBOUNCE_MS, resetTakenLinkForTests, takeResetLink } from "./reset-link";

/** The sentence for a refused forgot-password or reset ask. */
export function resetFailure(error: unknown): string {
    if (error instanceof JournalApiError) {
        if (error.code === "rate_limited") return "Too many requests. Try again in a few minutes.";
        if (error.status === 0) return "Couldn't reach the journal. Check your connection and try again.";
    }
    return errorMessage(error);
}

export const RESET_LINK_SENT =
    "If that account has an email address, we've sent a link to reset its password. It works once, for 30 minutes.";

export function ForgotPasswordForm({
    client,
    server,
    initialIdentifier,
    onBack,
}: {
    client: MatronJournalClient;
    server: string;
    initialIdentifier: string;
    onBack: () => void;
}): React.ReactElement {
    const presentation = useContext(SignInStepContext);
    const [identifier, setIdentifier] = useState(initialIdentifier);
    const [busy, setBusy] = useState(false);
    const [sent, setSent] = useState(false);
    const [error, setError] = useState<string>();

    const submit = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        if (busy || !identifier.trim()) return;
        setBusy(true);
        setError(undefined);
        try {
            await client.forgotPassword(server, identifier);
            setSent(true);
        } catch (failure) {
            setError(resetFailure(failure));
        }
        setBusy(false);
    };

    if (sent) {
        return (
            <div className="mj_LoginForm mj_TwoFactorStep" data-forgot-step="sent">
                {presentation ? (
                    <>
                        <presentation.Title>Check your email</presentation.Title>
                        <presentation.Message icon="mail">{RESET_LINK_SENT}</presentation.Message>
                    </>
                ) : (
                    <p className="mj_TwoFactorStep_text" role="status">
                        {RESET_LINK_SENT}
                    </p>
                )}
                <button
                    className="mj_LoginSubmit"
                    type="button"
                    data-autofocus
                    autoFocus={!!presentation}
                    onClick={onBack}
                >
                    Back to sign in
                </button>
            </div>
        );
    }

    return (
        <form className="mj_LoginForm mj_TwoFactorStep" data-forgot-step="ask" onSubmit={(e) => void submit(e)}>
            {presentation && <presentation.Title>Forgot password?</presentation.Title>}
            <label className="mj_LoginField" htmlFor="mj_LoginForm_identifier">
                <span className="mj_LoginField_label">Username or email</span>
                <input
                    id="mj_LoginForm_identifier"
                    type="text"
                    value={identifier}
                    onChange={(event) => setIdentifier(event.target.value)}
                    placeholder={presentation ? "alice@example.com" : undefined}
                    autoComplete={presentation ? "email" : "username"}
                    autoCorrect="off"
                    autoCapitalize="none"
                    autoFocus
                    required
                />
            </label>
            {error && (
                <div className="mj_Error mj_Login_error" role="alert">
                    {error}
                </div>
            )}
            <button className="mj_LoginSubmit" type="submit" disabled={busy || !identifier.trim()}>
                {busy ? "Sending…" : "Send reset link"}
            </button>
            <button className="mj_TwoFactorStep_back" type="button" onClick={onBack}>
                Back to sign in
            </button>
        </form>
    );
}

// ── /app/reset-password ──────────────────────────────────────────────────────────────────────

export const PASSWORD_RESET_DONE =
    "Your password has been reset. You've been signed out everywhere; sign in with your new password.";
export const RESET_LINK_INVALID = "This link has expired or has already been used. Ask for a new one.";

function ResetAction({ children, onClick }: { children: React.ReactNode; onClick: () => void }): React.ReactElement {
    const presentation = useContext(SignInStepContext);
    return (
        <button className="mj_LoginSubmit" type="button" autoFocus={!!presentation} onClick={onClick}>
            {children}
        </button>
    );
}

function ResetMessage({ invalid }: { invalid?: boolean }): React.ReactElement {
    const presentation = useContext(SignInStepContext);
    const message = invalid ? RESET_LINK_INVALID : PASSWORD_RESET_DONE;
    return presentation ? (
        <presentation.Message icon={invalid ? "alert" : "check"}>{message}</presentation.Message>
    ) : (
        <p className="mj_TwoFactorStep_text" role={invalid ? "alert" : "status"}>
            {message}
        </p>
    );
}

export function ResetPasswordPage({
    client,
    server,
    token,
    brand,
    logo,
    signedIn,
    onLeave,
}: {
    client: MatronJournalClient;
    /** The journal the link came from. */
    server: string;
    token: string;
    brand: string;
    logo: string;
    /** Whether this browser is signed in (then the page offers a way back instead of Forgot password?). */
    signedIn: boolean;
    /** Leave the page: for the sign-in screen, or its Forgot password? step. */
    onLeave: (next: "sign-in" | "forgot") => void;
}): React.ReactElement {
    const [phase, setPhase] = useState<"form" | "done" | "invalid">(token ? "form" : "invalid");
    const look = useLook("signin");
    const [next, setNext] = useState("");
    const [confirm, setConfirm] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();

    const submit = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        if (busy || !next || !confirm) return;
        const problem = newPasswordProblem(next, confirm);
        if (problem) {
            setError(problem);
            return;
        }
        setBusy(true);
        setError(undefined);
        try {
            await client.resetPassword(server, token, next);
            setNext("");
            setConfirm("");
            setPhase("done");
        } catch (failure) {
            if (failure instanceof JournalApiError && failure.code === "invalid_token") {
                setNext("");
                setConfirm("");
                setPhase("invalid");
            } else {
                setError(
                    failure instanceof JournalApiError && failure.code === "weak_password"
                        ? "Use at least 8 characters."
                        : resetFailure(failure),
                );
            }
        }
        setBusy(false);
    };

    // The page may mount while a field elsewhere has focus (its code arrives late): leave it there.
    const active = document.activeElement;
    const autoFocus = !(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement);
    const body = (
        <>
            {phase === "form" && (
                <form className="mj_LoginForm" onSubmit={(e) => void submit(e)}>
                    <label className="mj_LoginField" htmlFor="mj_ResetPassword_new">
                        <span className="mj_LoginField_label">New password</span>
                        <input
                            id="mj_ResetPassword_new"
                            type="password"
                            value={next}
                            onChange={(event) => setNext(event.target.value)}
                            autoComplete="new-password"
                            autoFocus={autoFocus}
                            required
                        />
                    </label>
                    <label className="mj_LoginField" htmlFor="mj_ResetPassword_confirm">
                        <span className="mj_LoginField_label">Confirm new password</span>
                        <input
                            id="mj_ResetPassword_confirm"
                            type="password"
                            value={confirm}
                            onChange={(event) => setConfirm(event.target.value)}
                            autoComplete="new-password"
                            required
                        />
                    </label>
                    {error && (
                        <div className="mj_Error mj_Login_error" role="alert">
                            {error}
                        </div>
                    )}
                    <button className="mj_LoginSubmit" type="submit" disabled={busy || !next || !confirm}>
                        {busy ? "Resetting…" : "Reset password"}
                    </button>
                </form>
            )}
            {phase === "done" && (
                <div className="mj_LoginForm mj_TwoFactorStep">
                    <ResetMessage />
                    <ResetAction onClick={() => onLeave("sign-in")}>Sign in</ResetAction>
                </div>
            )}
            {phase === "invalid" && (
                <div className="mj_LoginForm mj_TwoFactorStep">
                    <ResetMessage invalid />
                    {signedIn ? (
                        <ResetAction onClick={() => onLeave("sign-in")}>Back to {brand}</ResetAction>
                    ) : (
                        <>
                            <ResetAction onClick={() => onLeave("forgot")}>Forgot password?</ResetAction>
                            <button className="mj_TwoFactorStep_back" type="button" onClick={() => onLeave("sign-in")}>
                                Back to sign in
                            </button>
                        </>
                    )}
                </div>
            )}
        </>
    );
    const current = (
        <div className="mj_Login" data-reset-password={phase}>
            <main className="mj_Login_column">
                <img className="mj_Login_logo" src={logo} alt={brand} />
                <h1 className="mj_Login_title">{RESET_TITLE}</h1>
                {body}
            </main>
        </div>
    );
    if (look !== "new") return current;
    // The new look: the sign-in card (signin-new chunk) with this page's title, and its steps in
    // place of the sign-in form. Until the chunk arrives the card's frame shows; if it is late or
    // fails, the current page shows instead.
    const view: SignInView = {
        title: RESET_TITLE,
        brand,
        logo,
        fixedServer: true,
        autoFocus: false,
        server,
        onServer: ignore,
        username: "",
        onUsername: ignore,
        password: "",
        onPassword: ignore,
        busy,
        canSubmit: false,
        forgotEnabled: false,
        onForgot: ignore,
        onSubmit: ignore,
        step: <div data-reset-password={phase}>{body}</div>,
    };
    return <NewSignInScreen view={view} currentLook={current} />;
}
