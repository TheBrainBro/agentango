import { FileText, Paperclip, X } from 'lucide-react';
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';

import { addAttachments, fileSize, drawPreview, isImage, readableFiles } from './attachments';

type AttachmentsOptions = {
  attachments: File[];
  /** Without it, nothing can be attached. */
  onChange?: (attachments: File[]) => void;
  /** Why files cannot be attached now, if they cannot. */
  blocked?: string | null;
};

/**
 * Files chosen, pasted or dropped, with the limits of a message. A pasted text is left to the field,
 * and `rejected` says why the last files could not be added.
 */
export function useAttachments({ attachments, onChange, blocked = null }: AttachmentsOptions) {
  const [rejected, setRejected] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // Files are read before they are added, and the message may change meanwhile.
  const latest = useRef(attachments);
  latest.current = attachments;

  const attach = (files: File[]) => {
    if (!onChange || files.length === 0) return;
    if (blocked) {
      setRejected(blocked);
      return;
    }
    void readableFiles(files).then((readable) => {
      const result = addAttachments(latest.current, readable.files, readable.rejected);
      setRejected(result.rejected);
      if (result.attachments.length !== latest.current.length) {
        latest.current = result.attachments;
        onChange(result.attachments);
      }
    });
  };

  const remove = (index: number) => {
    setRejected(null);
    onChange?.(attachments.filter((_, position) => position !== index));
  };

  const paste = (event: ClipboardEvent) => {
    const files = Array.from(event.clipboardData.files);
    // Text that comes with an image, such as its name, is not pasted.
    if (files.length === 0 || !onChange) return;
    event.preventDefault();
    attach(files);
  };

  const carriesFiles = (event: DragEvent) => onChange !== undefined && event.dataTransfer.types.includes('Files');

  /** For the element where files can be dropped. */
  const dropTarget = {
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      setDragging(false);
      if (!carriesFiles(event)) return;
      event.preventDefault();
      attach(Array.from(event.dataTransfer.files));
    },
  };

  return { rejected, setRejected, dragging, attach, remove, paste, dropTarget };
}

/** The button that opens the file picker. */
export function AttachFilesButton({ disabled = false, title, onAttach }: { disabled?: boolean; title: string; onAttach: (files: File[]) => void }) {
  const fileInput = useRef<HTMLInputElement>(null);
  return (
    <>
      {/* Any file can be chosen: code and logs often have no type, and reading them says if they can go. */}
      <input
        ref={fileInput}
        className="sr-only"
        type="file"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          onAttach(Array.from(event.target.files ?? []));
          // The same file can be chosen again after removing it.
          event.target.value = '';
        }}
      />
      <button
        className="composer-attach"
        type="button"
        aria-label="Attach files"
        title={title}
        disabled={disabled}
        onClick={() => fileInput.current?.click()}
      >
        <Paperclip size={16} aria-hidden="true" />
      </button>
    </>
  );
}

export const ATTACH_TITLE = 'Attach images, PDFs or text files. You can also paste or drop them.';

/** The files that will go, each with a button to remove it. */
export function AttachedFiles({ files, onRemove }: { files: File[]; onRemove: (index: number) => void }) {
  if (files.length === 0) return null;
  return (
    <ul className="composer-attachments" aria-label="Attached files">
      {files.map((file, index) => <AttachedFile key={`${file.name}-${file.size}-${file.lastModified}-${index}`} file={file} onRemove={() => onRemove(index)} />)}
    </ul>
  );
}

function AttachedFile({ file, onRemove }: { file: File; onRemove: () => void }) {
  const image = isImage(file);
  return (
    <li className={`composer-attachment${image ? '' : ' is-file'}`} title={file.name}>
      {image ? <ImagePreview file={file} /> : <FileChip name={file.name} size={file.size} />}
      <button className="composer-attachment-remove" type="button" aria-label={`Remove ${file.name}`} onClick={onRemove}><X size={12} aria-hidden="true" /></button>
    </li>
  );
}

function ImagePreview({ file }: { file: File }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(true);
  useEffect(() => {
    let current = true;
    if (canvas.current) void drawPreview(canvas.current, file).catch(() => current && setDrawn(false));
    return () => {
      current = false;
    };
  }, [file]);
  // Where it cannot be drawn, the image itself.
  return drawn ? <canvas ref={canvas} role="img" aria-label={file.name} /> : <ImageFile file={file} />;
}

function ImageFile({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const created = URL.createObjectURL(file);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [file]);
  return url ? <img src={url} alt={file.name} /> : null;
}

/** A file that is not an image: its name and size. */
export function FileChip({ name, size }: { name: string; size: number }) {
  return (
    <span className="file-chip">
      <FileText size={16} aria-hidden="true" />
      <span className="file-chip-name">{name}</span>
      <small>{fileSize(size)}</small>
    </span>
  );
}
