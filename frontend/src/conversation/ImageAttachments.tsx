import { ImagePlus, X } from 'lucide-react';
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';

import { addAttachments, IMAGE_TYPES } from './attachments';

type ImageAttachmentsOptions = {
  attachments: File[];
  /** Without it, nothing can be attached. */
  onChange?: (attachments: File[]) => void;
  /** Why images cannot be attached now, if they cannot. */
  blocked?: string | null;
};

/**
 * Images chosen, pasted or dropped, with the limits of a message. A pasted text is left to the field,
 * and `rejected` says why the last files could not be added.
 */
export function useImageAttachments({ attachments, onChange, blocked = null }: ImageAttachmentsOptions) {
  const [rejected, setRejected] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const attach = (files: File[]) => {
    if (!onChange || files.length === 0) return;
    if (blocked) {
      setRejected(blocked);
      return;
    }
    const result = addAttachments(attachments, files);
    setRejected(result.rejected);
    if (result.attachments.length !== attachments.length) onChange(result.attachments);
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

  /** For the element where images can be dropped. */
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
export function AttachImagesButton({ disabled = false, title, onAttach }: { disabled?: boolean; title: string; onAttach: (files: File[]) => void }) {
  const fileInput = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={fileInput}
        className="sr-only"
        type="file"
        accept={IMAGE_TYPES.join(',')}
        multiple
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          onAttach(Array.from(event.target.files ?? []));
          // The same image can be chosen again after removing it.
          event.target.value = '';
        }}
      />
      <button
        className="composer-attach"
        type="button"
        aria-label="Attach images"
        title={title}
        disabled={disabled}
        onClick={() => fileInput.current?.click()}
      >
        <ImagePlus size={16} aria-hidden="true" />
      </button>
    </>
  );
}

/** The images that will go, each with a button to remove it. */
export function AttachedImages({ files, onRemove }: { files: File[]; onRemove: (index: number) => void }) {
  if (files.length === 0) return null;
  return (
    <ul className="composer-attachments" aria-label="Attached images">
      {files.map((file, index) => <AttachedImage key={`${file.name}-${file.size}-${file.lastModified}-${index}`} file={file} onRemove={() => onRemove(index)} />)}
    </ul>
  );
}

function AttachedImage({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const created = URL.createObjectURL(file);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [file]);
  return (
    <li className="composer-attachment" title={file.name}>
      {url && <img src={url} alt={file.name} />}
      <button className="composer-attachment-remove" type="button" aria-label={`Remove ${file.name}`} onClick={onRemove}><X size={12} aria-hidden="true" /></button>
    </li>
  );
}
