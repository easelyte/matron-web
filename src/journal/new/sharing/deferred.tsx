/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import React from "react";
import { deferred } from "../../lazy";
import type { SharingSheet as Sheet } from "./SharingSheet";
export const SharingSheet = deferred<React.ComponentProps<typeof Sheet>>(
    () => import("./SharingSheet").then((m) => m.SharingSheet),
    (props, failed) => (
        <button onClick={props.onClose}>{failed ? "Could not load sharing; close" : "Loading sharing…"}</button>
    ),
    false,
);
