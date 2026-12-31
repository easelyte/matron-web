/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new Chats look's chunk: its styles and the pieces that only the new look renders. Loaded by
 * chats-look.ts when the look is on.
 */

import "../legacy-palette.pcss";
import "../primitives/primitives.pcss";
import "../rich-text.pcss";
import "../composer-drop.pcss";
import "../composer.pcss";
import "./boxes.pcss";
import "./chat-list.pcss";
import "./chat-screen.pcss";
import "./chat-surfaces.pcss";
import "./timeline-parts.pcss";
import "./media-parts.pcss";
import "./chat-media.pcss";
import "./media-viewer.pcss";
import "../file-preview/preview-chrome.pcss";
import "./media-browser.pcss";
import "./composer-parts.pcss";
import "../people/people-card.pcss";

export { AttachGlyph } from "../composer-glyphs";
export {
    isRoomConversation,
    filterBoxes,
    chatTabCounts,
    chatAgentRoster,
    filterChatTab,
    foldChatPins,
    attachmentSize,
    sidebarSubagentSummary,
    sidebarNeedsYou,
} from "./model";
export { chatTitleMatches, chatTopicTitle, newRawChatTitle } from "./titles";
export { MessageAuthor, streamAgentName, streamName } from "./message-author";
export { pendingMessageLabel, messageAgentName, chatHeaderModel } from "./screen-model";
export {
    ActivityText,
    ChatAvatar,
    PhoneStatusAvatar,
    ChatHeaderMeta,
    CompactGlyph,
    FilesGlyph,
    findGlyphs,
    JumpGlyph,
    PlayGlyph,
    HeaderSearchButton,
    headerUsageCompact,
    MicGlyph,
    MissionGlyph,
    MoreGlyph,
    narrowHeaderItems,
    RoomsGlyph,
    PeopleGlyph,
    MessageCornerActions,
    GaugeGlyph,
    SendGlyph,
    SenderInitial,
    StopGlyph,
    UsagePanel,
    usagePanelMeters,
    UsageGaugeButton,
    UsageGlyph,
    TasksGlyph,
    usageWord,
} from "./ChatScreen";
export { ChatListEmpty, ChatListFilters, ChatRow, MorePinsButton } from "./ChatListParts";
export { ChatListWindow } from "./ChatListWindow";
export { NewChatLabel } from "./ListTabs";
export { ConnectionToast } from "./ConnectionToast";
export { UpdateToast } from "./UpdateToast";
export { ItemEmbedRow, itemEmbedClass } from "./ItemEmbedRow";
export { askCardClass, consentDecisions, spawnDenyLabel } from "./AskCards";
export { BrowserRestartSheet } from "./BrowserRestartSheet";
export { MediaViewerFrameNew } from "./MediaViewerFrameNew";

export { chatQuiet, coordinatorQuiet, quietNoticeFailure, quietSystemEvent, quietTranscript } from "./quiet-system";
export { eventRowDecoration, quietFold, quietLine, quietNoticePresentation } from "./QuietLine";
export { permissionCardDetails } from "./event-labels";
export { FeedbackHost } from "./FeedbackHost";
export {
    estimateHeaderFit,
    headerBoxName,
    headerMeterColumns,
    headerMeterWord,
    headerChatTitle,
    newHeaderMeters,
    observeHeaderFit,
} from "./header-fit";
export { ItemRef } from "./item-ref";
export { SummaryBody, summaryBlocks } from "./SummaryBody";
export { withBlockedLinks } from "./markdown-parts";
export { VoicePlayer } from "./VoicePlayer";
export { NewVoiceRecordingBar } from "./NewVoiceRecordingBar";
export { groupTimelineRows, systemThreadRows } from "./quiet-system";
export { quietSpawnNoise } from "./quiet-spawns";
export {
    collapseApproved,
    collapseItemReplies,
    finishedPermissions,
    finishedReminders,
    quietCuts,
    quietItemNumbers,
} from "./quiet-cuts";
export { QuietFold, SystemCard, SystemGroup, SpawnSystemCard } from "./SystemCards";

export { EmptyState } from "../primitives/EmptyState";

export { ReplyCard } from "./ReplyCard";
export { HelperGlyph, HelperChip, HelperLabel, HelperPaneHeader, HelperPaneScrim } from "./Subagents";
export { StepsCard } from "./StepsBody";

export { ChatMedia, AttachmentThumb, AttachmentRow } from "./ChatMedia";
export { groupMediaRows, mediaMessage, groupableMedia, mediaSegments } from "./media-groups";

export { readerInput, followReaderScroll } from "./reader-input";

export {
    NotificationAction,
    CoordinatorViewActions,
    RoutinesAction,
    QuietToggle,
    RequestsBrowser,
    RequestsGlyph,
    ModelEffortAction,
    NotifyOverflowMenu,
    RoomsOverflowMenu,
} from "./HeaderActions";

export { FileCardEvent, fileCardEvent } from "./FileCard";

export { weeklyForBox } from "../boxes/model";
