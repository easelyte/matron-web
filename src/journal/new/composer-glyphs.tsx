/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { PrototypeIcon } from "./prototype-icon";

/** Attach: a plain plus, no circle. */
export function AttachGlyph(): React.ReactElement {
    return <PrototypeIcon name="plus" className="mn_BarGlyph" />;
}

/** The arrow inside the round accent Send button. */
/* The bar's glyphs: the design's own drawings, at its 1.5 stroke. */

export function SendGlyph(): React.ReactElement {
    return <PrototypeIcon name="send" className="mn_SendGlyph" />;
}

/** Voice note: the mic capsule on its stand. */
export function MicGlyph(): React.ReactElement {
    return <PrototypeIcon name="mic" className="mn_BarGlyph" />;
}
