/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new tasks look's chunk (see ../../tasks-look.ts): For you's item detail skin, used as it
 * is (../../tracker/ItemSkin.tsx), the file cards shared with the file preview, and the styles
 * for item rows, the inbox list, the briefing card and the chat's item cards.
 */

import "../legacy-palette.pcss";
import "../primitives/primitives.pcss";
import "../rich-text.pcss";
import "../composer-drop.pcss";
import "../composer.pcss";
import "../for-you/item-detail.pcss";
import "../file-preview/file-card.pcss";
import "./tasks.pcss";

/** Mounted by nothing: loading this module is what puts the styles on the page. */
export function TasksSkin(): null {
    return null;
}

export { TaskSidebarDetail, type TaskSidebarDetailProps } from "./TaskSidebarDetail";
export { TaskSidebarPlacement } from "./TaskSidebarPlacement";

export { TaskSidebarEmpty } from "./TaskSidebarEmpty";

export { TaskSidebarRow } from "./TaskSidebarRow";
