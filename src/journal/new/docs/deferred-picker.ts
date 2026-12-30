/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import type { ComponentProps } from "react";
import { deferred } from "../../lazy";

export const DocSharePicker = deferred<ComponentProps<typeof import("./SharePicker").default>>(
    () => import(/* webpackChunkName: "doc-share-picker" */ "./SharePicker").then((ui) => ui.default),
    () => null,
    false,
);
