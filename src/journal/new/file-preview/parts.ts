/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Shared renderers from the Files viewer. The preview assembles these references in its lazy
 * root; webpack shares the renderers with the full viewer without putting them in the entry.
 */

import { extensionOf, humanizeSize } from "../../files/format";
import { pickPreviewKind } from "../../files/previewKind";
import { CodePreview } from "../../files/preview/CodePreview";
import { GenericPreview } from "../../files/preview/GenericPreview";
import { ImagePreview } from "../../files/preview/ImagePreview";
import { MarkdownPreview } from "../../files/preview/MarkdownPreview";
import { MediaPreview } from "../../files/preview/MediaPreview";
import { MediaErrorContext, PreviewStatus, TextResourceView } from "../../files/preview/PreviewChrome";
import { useAsyncResource } from "../../files/preview/useAsyncResource";
import { INLINE_TEXT_MAX, PDF_PAGE_CAP } from "../../files/limits";
import { TooLargePreview } from "../../files/preview/TooLargePreview";
import { CloseIcon } from "../../icons";
import { lookAttribute } from "../../look";

export const previewParts = {
    extensionOf,
    humanizeSize,
    pickPreviewKind,
    CodePreview,
    GenericPreview,
    ImagePreview,
    MarkdownPreview,
    MediaPreview,
    MediaErrorContext,
    PreviewStatus,
    TextResourceView,
    useAsyncResource,
    TooLargePreview,
    INLINE_TEXT_MAX,
    PDF_PAGE_CAP,
    CloseIcon,
    lookAttribute,
};

export type PreviewParts = typeof previewParts;
