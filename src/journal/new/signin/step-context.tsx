/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { createContext, type ComponentType, type ReactNode } from "react";
import type { TwoFactorSetup } from "../../types";

export interface StepPresentation {
    Title: ComponentType<{ children: string }>;
    Message: ComponentType<{ icon: "mail" | "check" | "alert"; children: ReactNode }>;
    CopyButton: ComponentType<{ text: string; label: string; action: string; className?: string }>;
    Setup: ComponentType<{ setup: TwoFactorSetup; qr: ReactNode }>;
}

/** Only provided inside the loaded new sign-in card; fallback forms keep their original look. */
export const SignInStepContext = createContext<StepPresentation | null>(null);
