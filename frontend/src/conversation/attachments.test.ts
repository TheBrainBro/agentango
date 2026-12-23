import { afterEach, describe, expect, it, vi } from 'vitest';

import { addAttachments, imagePreview, MAX_ATTACHMENT_BYTES, readableFiles, sentFiles } from './attachments';

const image = (name: string, size = 10, type = 'image/png') => new File([new Uint8Array(size)], name, { type });

describe('attachments', () => {
  it('takes images, PDFs and text files, and says why the other files cannot go', async () => {
    const files = [
      image('new.jpg', 10, 'image/jpeg'),
      new File(['%PDF-1.4'], 'spec.pdf'),
      new File(['línea uno\n'], 'notes.txt', { type: 'text/plain' }),
      new File([new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0])], 'tool'),
      new File([new Uint8Array([0x63, 0x61, 0x66, 0xe9])], 'latin1.txt'),
      image('huge.png', MAX_ATTACHMENT_BYTES + 1),
    ];

    const { files: readable, rejected } = await readableFiles(files);

    expect(readable.map((file) => file.name)).toEqual(['new.jpg', 'spec.pdf', 'notes.txt']);
    expect(rejected).toEqual([
      'tool is not an image, a PDF or a text file.',
      'latin1.txt is not an image, a PDF or a text file.',
      'huge.png is larger than 5 MB.',
    ]);
    expect(addAttachments([image('kept.png')], readable, rejected).rejected).toBe(rejected.join(' '));
  });

  it('keeps a message under its limits', () => {
    const ten = Array.from({ length: 10 }, (_, index) => image(`${index}.png`));
    expect(addAttachments(ten, [image('eleventh.png'), image('twelfth.png')])).toEqual({ attachments: ten, rejected: 'A message can have up to 10 files.' });

    const large = Array.from({ length: 4 }, (_, index) => image(`${index}.png`, MAX_ATTACHMENT_BYTES));
    expect(addAttachments(large, [image('one more.png')]).rejected).toBe('The files of a message can have up to 20 MB.');
  });
});

describe('sent images', () => {
  const sent = { id: 'image-1', name: 'screen.png', url: '/api/v1/projects/p/attachments/image-1/', mediaType: 'image/png', size: 3 };

  it('become files again, to send the message once more', async () => {
    const load = vi.fn(async () => new Response('png', { headers: { 'Content-Type': 'image/png' } }));

    const [file] = await sentFiles([sent], load);

    expect(load).toHaveBeenCalledWith(sent.url, { credentials: 'same-origin' });
    expect(file.name).toBe('screen.png');
    expect(file.type).toBe('image/png');
  });

  it('say which one could not be loaded', async () => {
    const load = vi.fn(async () => new Response(null, { status: 404 }));

    await expect(sentFiles([sent], load)).rejects.toThrow('The file screen.png could not be loaded.');
  });
});

describe('image previews', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('draws a small copy of the image, with its proportions', async () => {
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 3400, height: 2200, close })));
    const drawImage = vi.fn();
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toBlob: (done: (blob: Blob) => void) => done(new Blob(['small'], { type: 'image/png' })) };
    vi.spyOn(document, 'createElement').mockReturnValueOnce(canvas as unknown as HTMLCanvasElement);

    const preview = await imagePreview(new File(['large'], 'screen.png', { type: 'image/png' }));

    expect(await preview.text()).toBe('small');
    expect([canvas.width, canvas.height]).toEqual([173, 112]);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 173, 112);
    expect(close).toHaveBeenCalled();
  });
});
