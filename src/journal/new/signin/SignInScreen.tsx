/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Sign-in and the welcome screen in the new look, shown when `look.signin` is `new`. Both are
 * views only. LoginScreen (components.tsx) owns the fields, the checks and the call to the client,
 * and builds the Forgot password? and two-factor steps; it hands all of that over as a SignInView.
 *
 * One centred card on the page surface, labels above the fields, one filled button. When a step
 * is open it renders inside the same card, in place of the form, and signin.pcss restyles its
 * fields and buttons. The page, card and head styles are in signin-frame.pcss, which the loading
 * frame shares. Loaded in its own chunk (deferred-ui.tsx), so the current look never downloads it.
 */

import React, { useState, type ReactNode } from "react";

import { lookAttribute } from "../../look";
import { SignInStepContext } from "./step-context";
import { StepTitleContext, stepPresentation } from "./StepPresentation";
import type { SignInView } from "./types";
import "../legacy-palette.pcss";
import "../primitives/primitives.pcss";
import "./signin-frame.pcss";
import "./signin.pcss";

export function SignInScreen({
    view,
}: {
    view: SignInView;
    /** The current look, which deferred-ui shows if this chunk cannot load. Not drawn here. */
    currentLook?: ReactNode;
}): React.ReactElement {
    const [stepTitle, setStepTitle] = useState<string>();
    return (
        <div className="mn_SignInPage" {...lookAttribute("new")}>
            <main className="mn_SignIn">
                <section className="mn_SignIn_card" aria-labelledby="mn_SignIn_title">
                    <header className="mn_SignIn_head">
                        <span className="mn_SignIn_logo mn_BrandMark" role="img" aria-label={view.brand} />
                        <h1 className="mn_SignIn_title" id="mn_SignIn_title">
                            {stepTitle ?? view.title ?? `Sign in to ${view.brand}`}
                        </h1>
                        {view.serverNote && !stepTitle && <p className="mn_SignIn_note">{view.serverNote}</p>}
                    </header>
                    {view.step ? (
                        <StepTitleContext.Provider value={setStepTitle}>
                            <SignInStepContext.Provider value={stepPresentation}>
                                <div className="mn_SignIn_step">{view.step}</div>
                            </SignInStepContext.Provider>
                        </StepTitleContext.Provider>
                    ) : (
                        <SignInForm view={view} />
                    )}
                </section>
                {view.privacyPolicyUrl && (
                    <a className="mn_SignIn_privacy" href={view.privacyPolicyUrl} target="_blank" rel="noreferrer">
                        Privacy policy
                    </a>
                )}
            </main>
        </div>
    );
}

function SignInForm({ view }: { view: SignInView }): React.ReactElement {
    return (
        <form className="mn_SignIn_form" onSubmit={view.onSubmit}>
            {!view.fixedServer && (
                <label className="mn_SignIn_field" htmlFor="mj_LoginForm_server">
                    <span className="mn_SignIn_label">Server</span>
                    <input
                        id="mj_LoginForm_server"
                        className="mn_SignIn_input"
                        type="text"
                        inputMode="url"
                        value={view.server}
                        onChange={(event) => view.onServer(event.target.value)}
                        placeholder="https://your-server.example.com"
                        autoComplete="url"
                        autoCorrect="off"
                        autoCapitalize="none"
                        required
                        autoFocus={view.autoFocus}
                    />
                </label>
            )}
            <label className="mn_SignIn_field" htmlFor="mj_LoginForm_username">
                <span className="mn_SignIn_label">Username</span>
                <input
                    id="mj_LoginForm_username"
                    className="mn_SignIn_input"
                    type="text"
                    value={view.username}
                    onChange={(event) => view.onUsername(event.target.value)}
                    placeholder="alice"
                    autoComplete="username"
                    autoCorrect="off"
                    autoCapitalize="none"
                    required
                    autoFocus={view.autoFocus && view.fixedServer}
                />
            </label>
            <label className="mn_SignIn_field" htmlFor="mj_LoginForm_password">
                <span className="mn_SignIn_label">Password</span>
                <input
                    id="mj_LoginForm_password"
                    className="mn_SignIn_input"
                    type="password"
                    value={view.password}
                    onChange={(event) => view.onPassword(event.target.value)}
                    autoComplete="current-password"
                    required
                />
            </label>
            {view.error && (
                <div className="mn_SignIn_error" role="alert">
                    {view.error}
                </div>
            )}
            <div className="mn_SignIn_actions">
                <button className="mn_SignIn_submit" type="submit" disabled={!view.canSubmit}>
                    {view.busy ? "Signing in…" : "Sign in"}
                </button>
                {view.forgotEnabled && (
                    <button
                        type="button"
                        className="mn_SignIn_plain"
                        data-action="forgot-password"
                        onClick={view.onForgot}
                    >
                        Forgot password?
                    </button>
                )}
            </div>
        </form>
    );
}

/** The signed-in first screen before any chat is open, in the new look. */
export function WelcomeScreen({
    brand,
}: {
    brand: string;
    logo: string;
    /** The current look, which deferred-ui shows if this chunk cannot load. Not drawn here. */
    currentLook?: ReactNode;
}): React.ReactElement {
    return (
        <main className="mn_Welcome" {...lookAttribute("new")}>
            <section className="mn_SignIn_card mn_Welcome_card">
                <span className="mn_SignIn_logo mn_Welcome_logo mn_BrandMark" role="img" aria-label={brand} />
                <h1 className="mn_SignIn_title mn_Welcome_title">Welcome to {brand}</h1>
            </section>
        </main>
    );
}
