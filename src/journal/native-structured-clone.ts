/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/** Stands in for the copy the Markdown packages bring (see webpack.config.mjs). */
export default <T>(value: T): T => structuredClone(value);
