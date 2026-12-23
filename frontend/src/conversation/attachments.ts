import type { SentAttachment } from '../types/canvas';

/**
 * What a message can carry: images, PDFs and text files. The backend checks the same rules and has
 * the last word. Images go to the agent as images, the other files as their path.
 */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const MAX_ATTACHMENTS = 10;
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

const megabytes = (size: number) => `${size / (1024 * 1024)} MB`;

/** An image, by what the browser says, or a sent attachment, by what the backend found. */
export function isImage(file: { type: string } | { mediaType: string }): boolean {
  return IMAGE_TYPES.includes('mediaType' in file ? file.mediaType : file.type);
}

/** The files that can go in a message, and why the others cannot. A file that is not an image is read: the browser often has no type for code or logs. */
export async function readableFiles(files: File[]): Promise<{ files: File[]; rejected: string[] }> {
  const problems = await Promise.all(files.map(fileProblem));
  return {
    files: files.filter((_, index) => !problems[index]),
    rejected: problems.filter((problem): problem is string => problem !== null),
  };
}

async function fileProblem(file: File): Promise<string | null> {
  const name = file.name || 'This file';
  if (file.size > MAX_ATTACHMENT_BYTES) return `${name} is larger than ${megabytes(MAX_ATTACHMENT_BYTES)}.`;
  if (isImage(file)) return null;
  const content = new Uint8Array(await file.arrayBuffer());
  return isPdf(content) || isText(content) ? null : `${name} is not an image, a PDF or a text file.`;
}

/** Adds readable files while the message stays under its limits, and says why the rest cannot go. */
export function addAttachments(current: File[], added: File[], rejected: string[] = []): { attachments: File[]; rejected: string | null } {
  const attachments = [...current];
  const reasons = [...rejected];
  for (const file of added) {
    if (attachments.length >= MAX_ATTACHMENTS) reasons.push(`A message can have up to ${MAX_ATTACHMENTS} files.`);
    else if (totalSize(attachments) + file.size > MAX_TOTAL_BYTES) reasons.push(`The files of a message can have up to ${megabytes(MAX_TOTAL_BYTES)}.`);
    else attachments.push(file);
  }
  return { attachments, rejected: reasons.length > 0 ? [...new Set(reasons)].join(' ') : null };
}

const PDF_START = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

function isPdf(content: Uint8Array): boolean {
  return PDF_START.every((byte, index) => content[index] === byte);
}

function isText(content: Uint8Array): boolean {
  if (content.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(content);
    return true;
  } catch {
    return false;
  }
}

function totalSize(files: File[]): number {
  return files.reduce((total, file) => total + file.size, 0);
}

/** The files of a message that was sent, to send again. */
export async function sentFiles(attachments: SentAttachment[], load: typeof fetch = fetch): Promise<File[]> {
  return Promise.all(attachments.map(async (attachment) => {
    const response = await load(attachment.url, { credentials: 'same-origin' });
    if (!response.ok) throw new Error(`The file ${attachment.name} could not be loaded. Write the message again.`);
    const blob = await response.blob();
    return new File([blob], attachment.name, { type: blob.type });
  }));
}

/** The shorter side of an image preview: twice the 56 pixels it shows, for Retina screens. */
export const PREVIEW_SIZE = 112;

/**
 * A small copy of an image, for its preview before sending. WebKit, as in the desktop app, decodes a
 * large image again when it repaints, and a full screenshot in the preview blinked at every key.
 */
export async function imagePreview(file: File, size = PREVIEW_SIZE): Promise<Blob> {
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, size / Math.min(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The preview could not be drawn.');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The preview could not be drawn.'))), 'image/png');
    });
  } finally {
    image.close();
  }
}

/** A size as people read it. */
export function fileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
