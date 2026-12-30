/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { DOC_SHARE_ASK, type ClientState } from "../../types";

export const DOC_GOOGLE_ASK = "doc_google_share_ask";

/** Whether an item may be offered now: each kind of share ask needs its own part of the journal. */
export const docAskOn = (state: Pick<ClientState, "docsShareEnabled" | "googleDocsEnabled">, consent: unknown) =>
    consent === DOC_GOOGLE_ASK
        ? !!state.googleDocsEnabled
        : consent !== DOC_SHARE_ASK || state.docsShareEnabled === true;
