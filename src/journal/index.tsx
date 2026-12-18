/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/fira-code/latin-400.css";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";

import { registerAppWorker, runsInstalled, unregisterAppWorker } from "./app-worker";
import { MatronJournalClient } from "./client";
import { MatronApp } from "./components";
import "../design/matron-tokens.css";
import "./shell.pcss";
import "./controls.pcss";
import "./journal.pcss";
import "./tracker.pcss";
import "./subagents.pcss";
import "./mobile.pcss";
import "./coordinator.pcss";

import { AppErrorBoundary } from "./error-view";
import { getLook } from "./look";
import { reportChunkError } from "./chunk-error";
import { ChunkUpdatePrompt } from "./update-check";
import { debugTapsEnabled } from "./debug-taps-flag";
import { installFieldZoomGuard } from "./ios-field-zoom";

// Before the first render: where focus cannot zoom, fields that opt in are set at body size.
installFieldZoomGuard(document, {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: runsInstalled(window),
});

if (debugTapsEnabled(location.search)) {
    void import(/* webpackChunkName: "debug-taps" */ "./debug-taps").then(
        (m) => m.installDebugTaps(),
        reportChunkError,
    );
}

const container = document.getElementById("matron");
if (!container) throw new Error("Matron application container is missing");

window.addEventListener("unhandledrejection", (event) => reportChunkError(event.reason));
const client = new MatronJournalClient();
createRoot(container).render(
    <React.StrictMode>
        {getLook("shell") === "new" ? (
            <>
                <AppErrorBoundary>
                    <MatronApp client={client} />
                </AppErrorBoundary>
                <ChunkUpdatePrompt />
            </>
        ) : (
            <MatronApp client={client} />
        )}
    </React.StrictMode>,
);
void client.initialise();

window.addEventListener(
    "load",
    () =>
        // The off switch is fixed at build time, so a normal build carries none of its code.
        process.env.OFFLINE_SHELL_OFF === "1"
            ? void unregisterAppWorker(
                  navigator.serviceWorker,
                  process.env.PUBLIC_PATH || "/",
                  "caches" in window ? window.caches : undefined,
              )
            : registerAppWorker({
                  serviceWorker: navigator.serviceWorker,
                  publicPath: process.env.PUBLIC_PATH || "/",
                  production: process.env.NODE_ENV === "production",
                  standalone: runsInstalled(window),
                  pageUrl: location.href,
              }),
    { once: true },
);
