/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError, type JournalApi } from "./api";
import { errorMessage, uploadTimeoutMsFor } from "./client";

export const AVATAR_PICTURE_TYPES = "image/png,image/jpeg,image/webp";
const SIZE = 256;
const MAX_BYTES = 512 * 1024;

export async function prepareAvatarPicture(file: File): Promise<Blob> {
    if (!AVATAR_PICTURE_TYPES.split(",").includes(file.type)) {
        throw new Error("Choose a PNG, JPEG or WebP picture.");
    }

    const image = await createImageBitmap(file).catch(() => {
        throw new Error("This picture could not be opened.");
    });
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    try {
        const context = canvas.getContext("2d");
        if (!context) throw new Error("This browser could not resize the picture.");
        const side = Math.min(image.width, image.height);
        context.imageSmoothingQuality = "high";
        context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
    } finally {
        image.close();
    }

    const encode = (type: string, quality?: number): Promise<Blob | null> =>
        new Promise((resolve) => canvas.toBlob(resolve, type, quality));
    // Browsers without WebP encoding may already return a PNG for the first call.
    const picture = (await encode("image/webp", 0.9)) ?? (await encode("image/png"));
    if (!picture || picture.size === 0) throw new Error("This browser could not save the picture.");
    if (picture.size > MAX_BYTES) throw new Error("The resized picture exceeds 512 KB.");
    return picture;
}

export async function uploadAvatar(
    api: JournalApi,
    preparePicture: () => Promise<Blob>,
    current: () => boolean,
): Promise<string | undefined> {
    const picture = await preparePicture();
    const bytes = await picture.arrayBuffer();
    if (!current()) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), uploadTimeoutMsFor(picture.size));
    try {
        return (await api.uploadMedia(bytes, picture.type, controller.signal)).media_id;
    } finally {
        window.clearTimeout(timer);
    }
}

export function boxAvatarError(error: unknown, remove: boolean): Error {
    const messages: Record<string, string> = {
        invalid_box_avatar: "The journal did not accept that picture.",
        box_avatar_not_found: "That picture is no longer available. Choose it again.",
        box_avatar_invalid_type: "Choose a PNG, JPEG or WebP picture.",
        box_avatar_too_large: "The picture exceeds 512 KB.",
        not_found: "This box is no longer available.",
    };
    const detail =
        error instanceof JournalApiError && error.code && Object.hasOwn(messages, error.code)
            ? messages[error.code]
            : errorMessage(error);
    return new Error(`Couldn't ${remove ? "remove" : "save"} the picture. ${detail}`);
}
