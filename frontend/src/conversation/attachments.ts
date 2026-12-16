import type { SentImage } from '../types/canvas';

/** The images a message can carry. The backend checks the same limits and has the last word. */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const MAX_ATTACHMENTS = 10;
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

const megabytes = (size: number) => `${size / (1024 * 1024)} MB`;

/** Adds the files that can go with the message, and says why the others cannot. */
export function addAttachments(current: File[], added: File[]): { attachments: File[]; rejected: string | null } {
  const attachments = [...current];
  const reasons: string[] = [];
  for (const file of added) {
    const name = file.name || 'This file';
    if (!IMAGE_TYPES.includes(file.type)) reasons.push(`${name} is not a PNG, JPEG, GIF or WebP image.`);
    else if (file.size > MAX_ATTACHMENT_BYTES) reasons.push(`${name} is larger than ${megabytes(MAX_ATTACHMENT_BYTES)}.`);
    else if (attachments.length >= MAX_ATTACHMENTS) reasons.push(`A message can have up to ${MAX_ATTACHMENTS} images.`);
    else if (totalSize(attachments) + file.size > MAX_TOTAL_BYTES) reasons.push(`The images of a message can have up to ${megabytes(MAX_TOTAL_BYTES)}.`);
    else attachments.push(file);
  }
  return { attachments, rejected: reasons.length > 0 ? [...new Set(reasons)].join(' ') : null };
}

function totalSize(files: File[]): number {
  return files.reduce((total, file) => total + file.size, 0);
}

/** The images of a message that was sent, as files to send again. */
export async function sentFiles(images: SentImage[], load: typeof fetch = fetch): Promise<File[]> {
  return Promise.all(images.map(async (image) => {
    const response = await load(image.url, { credentials: 'same-origin' });
    if (!response.ok) throw new Error(`The image ${image.name} could not be loaded. Write the message again.`);
    const blob = await response.blob();
    return new File([blob], image.name, { type: blob.type });
  }));
}
