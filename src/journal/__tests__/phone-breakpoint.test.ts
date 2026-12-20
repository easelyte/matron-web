/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { CHAT_PANE_NARROW_PX } from "../chats-look";
import { SHELL_PHONE_MAX } from "../new/shell/shell-layout";

// The chat header's fold (JS) and its phone styles (CSS) change at one width: the shell's phone
// maximum. At exactly 600px the header is the wide one in both, so Session status shows once.
test("the header's JS fold and CSS phone block share the shell's phone breakpoint", () => {
    expect(CHAT_PANE_NARROW_PX).toBe(SHELL_PHONE_MAX);
    const css = readFileSync(join(__dirname, "../new/chats/chat-screen.pcss"), "utf8");
    expect(css).toContain(`@media (max-width: ${SHELL_PHONE_MAX}px) {\n    /* Back in a 44px circle`);
});
