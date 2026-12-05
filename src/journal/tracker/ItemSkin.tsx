/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new item detail outside For you (the new tasks look, ../tasks-look.ts). For you's detail
 * skin (new/for-you/item-detail.pcss) is scoped to its detail pane under the new look's attribute;
 * this stands in for that pane, unchanged, so the detail wears the same skin wherever it shows.
 * The outer element is also the skin's size container, so a narrow host (the chat's task sidebar)
 * gets For you's narrow rules (new/tasks/tasks.pcss).
 */

import React from "react";

import { RichTextContext } from "../markdown";
import { TasksDetailContext } from "./detail-variant";

export function ItemSkin({ children }: { children: React.ReactNode }): React.ReactElement {
    return (
        <div className="mn_ItemSkin" data-look="new">
            <div className="mn_FyDetail">
                <RichTextContext.Provider value>
                    <TasksDetailContext.Provider value>{children}</TasksDetailContext.Provider>
                </RichTextContext.Provider>
            </div>
        </div>
    );
}
