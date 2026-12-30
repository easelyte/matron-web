/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { createContext } from "react";
import type { MatronJournalClient } from "../../client";
import type { Session } from "../../types";
import type { DocsSource, DocSummary } from "./source";
/** The harness supplies a source here. Production negotiates support on the socket. */
export const DocsSourceContext = /* #__PURE__ */ createContext<
    | {
          source: DocsSource;
          enabled: boolean;
          cardDocId?: string;
          confirmDelete?: boolean;
      }
    | undefined
>(undefined);

export interface ChatDocs {
    conversationId: string;
    source: DocsSource;
    account: Session;
    shareClient?: MatronJournalClient;
    editClient?: MatronJournalClient;
    googleClient?: MatronJournalClient;
    ui: typeof import("./entrances");
    Panel: typeof import("./panel").default;
    agent: string;
    documents: readonly DocSummary[];
    card?: DocSummary;
    confirmDelete?: boolean;
    selected?: DocSummary;
    reading: boolean;
    narrow: boolean;
    open(docId: string, opener: HTMLElement | null): void;
    close(restoreFocus?: boolean): void;
    setReading(reading: boolean): void;
}

export const ChatDocsContext = /* #__PURE__ */ createContext<ChatDocs | undefined>(undefined);
