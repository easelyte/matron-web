/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/** These overlays own Escape while open, before a panel or helper session handles it. */
export const ESCAPE_OWNERS =
    ".mj_MediaViewer_scrim,.mj_MediaBrowser_scrim,.mj_EventSource_scrim,.mj_UploadConfirm_scrim,.mj_NewSessionSheet,.mn_NsScrim,.mj_SettingsScrim,.mj_EventRowMenu,.mj_ConversationMenu,.mj_HeaderMenu,[role='menu']";

export const PREVIEW_ESCAPE_OWNERS = ESCAPE_OWNERS + ",.mj_SubChatPane_covering";
