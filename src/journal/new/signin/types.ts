/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * What the sign-in screen shows, worked out once by LoginScreen (components.tsx) and drawn by
 * either look: the current one, or the new one in SignInScreen.tsx. The state, the checks and the
 * calls to the client all live in LoginScreen; a view only reads these fields and calls back.
 */

import type { FormEvent, ReactNode } from "react";

export interface SignInView {
    /** The card's title; "Sign in to {brand}" when absent (the reset-password page sets its own). */
    title?: string;
    brand: string;
    logo: string;
    /** config.json fixes the server: no Server field, and the host is named under the title. */
    fixedServer: boolean;
    /** Focus the first field on mount; false while the user is already in a field. */
    autoFocus: boolean;
    /** "Signing in to chat.example.com", when the server is fixed. */
    serverNote?: string;
    server: string;
    onServer: (value: string) => void;
    username: string;
    onUsername: (value: string) => void;
    password: string;
    onPassword: (value: string) => void;
    busy: boolean;
    /** Every visible field filled in and no request in flight. */
    canSubmit: boolean;
    error?: string;
    /** The server sends mail, so Forgot password? is offered. */
    forgotEnabled: boolean;
    onForgot: () => void;
    onSubmit: (event: FormEvent) => void;
    /** The Forgot password? or two-factor step, shown in place of the form. */
    step: ReactNode | null;
    privacyPolicyUrl?: string;
}
