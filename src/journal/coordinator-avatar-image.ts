/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

export const COORDINATOR_PICTURE_TYPES = "image/png,image/jpeg,image/webp";
const SIZE = 256;
const MAX_BYTES = 512 * 1024;

export async function prepareCoordinatorPicture(file: File): Promise<Blob> {
    if (!COORDINATOR_PICTURE_TYPES.split(",").includes(file.type)) {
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
