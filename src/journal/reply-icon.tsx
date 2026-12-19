/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { AdaptiveIcon } from "./adaptive-icon";

// Reply with a quote: a back arrow turning down into the reply (the prototype's "reply"). Apart
// from icons.tsx, so it loads with the message menu and the Reply controls, not the first page.
export function ReplyIcon(props: React.SVGProps<SVGSVGElement>): React.ReactElement {
    return (
        <AdaptiveIcon drawing="reply" {...props}>
            <path d="m9 17-5-5 5-5" />
            <path d="M20 18v-2a4 4 0 0 0-4-4H4" />
        </AdaptiveIcon>
    );
}
