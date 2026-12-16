import { describe, expect, it } from 'vitest';

import { addAttachments, MAX_ATTACHMENT_BYTES } from './attachments';

const image = (name: string, size = 10, type = 'image/png') => new File([new Uint8Array(size)], name, { type });

describe('attachments', () => {
  it('adds the images and says why the other files cannot go', () => {
    const kept = image('kept.png');
    const { attachments, rejected } = addAttachments([kept], [image('new.jpg', 10, 'image/jpeg'), image('notes.txt', 10, 'text/plain'), image('huge.png', MAX_ATTACHMENT_BYTES + 1)]);

    expect(attachments.map((file) => file.name)).toEqual(['kept.png', 'new.jpg']);
    expect(rejected).toBe('notes.txt is not a PNG, JPEG, GIF or WebP image. huge.png is larger than 5 MB.');
  });

  it('keeps a message under its limits', () => {
    const ten = Array.from({ length: 10 }, (_, index) => image(`${index}.png`));
    expect(addAttachments(ten, [image('eleventh.png'), image('twelfth.png')])).toEqual({ attachments: ten, rejected: 'A message can have up to 10 images.' });

    const large = Array.from({ length: 4 }, (_, index) => image(`${index}.png`, MAX_ATTACHMENT_BYTES));
    expect(addAttachments(large, [image('one more.png')]).rejected).toBe('The images of a message can have up to 20 MB.');
  });
});
