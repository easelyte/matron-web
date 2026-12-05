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

const container = document.getElementById("matron");
if (!container) throw new Error("Matron application container is missing");

const client = new MatronJournalClient();
createRoot(container).render(
    <React.StrictMode>
        <MatronApp client={client} />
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
