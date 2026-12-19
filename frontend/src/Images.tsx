import { locale, tr } from "./i18n";
import type { Attachment } from "./shared/contracts";
import * as Dialog from "@radix-ui/react-dialog";
import { Download, FileText, Minimize2, X, ZoomIn } from "lucide-react";
import { useState } from "react";

export function ImagePreview({
  url,
  label,
  filename,
  caption,
  onError,
}: {
  url: string;
  label: string;
  filename?: string;
  caption?: boolean;
  onError?: () => void;
}) {
  const [zoom, setZoom] = useState(false);
  return (
    <Dialog.Root onOpenChange={() => setZoom(false)}>
      <Dialog.Trigger
        className="image-preview"
        aria-label={tr("Открыть ·") + " " + label}
      >
        <img loading="lazy" src={url} alt={label} onError={onError} />
        {caption && (
          <span className="image-caption">
            <span className="truncate">{label}</span>
            <ZoomIn aria-hidden />
          </span>
        )}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="image-veil" />
        <Dialog.Content className="image-viewer" aria-describedby={undefined}>
          <div className="flex items-center gap-2">
            <Dialog.Title className="mr-auto truncate">{label}</Dialog.Title>
            {filename && (
              <a
                className="icon"
                href={url}
                download={filename}
                aria-label={tr("Скачать снимок")}
                title={tr("Скачать снимок")}
              >
                <Download />
              </a>
            )}
            <button
              className="icon"
              aria-label={zoom ? tr("Вписать в окно") : tr("Исходный размер")}
              title={zoom ? tr("Вписать в окно") : tr("Исходный размер")}
              onClick={() => setZoom(!zoom)}
            >
              {zoom ? <Minimize2 /> : <ZoomIn />}
            </button>
            <Dialog.Close className="icon" aria-label={tr("Закрыть просмотр")}>
              <X />
            </Dialog.Close>
          </div>
          <div className="image-canvas" data-zoom={zoom} tabIndex={0}>
            <img src={url} alt={label} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function DocumentChip({
  file,
  remove,
}: {
  file: Attachment;
  remove?: () => void;
}) {
  const label = file.name;
  const size = new Intl.NumberFormat(locale(), {
    maximumFractionDigits: 1,
  }).format(Math.max(0.1, file.size / 1024));
  return (
    <div className="attachment">
      <Dialog.Root>
        <Dialog.Trigger
          className="file-chip"
          title={label}
          disabled={!file.text}
        >
          <FileText size={20} aria-hidden />
          <span className="min-w-0">
            <strong className="block truncate">{label}</strong>
            <small>
              {size} {tr("КБ")} · {tr("Текст")}
            </small>
          </span>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="scrim fixed inset-0" />
          <Dialog.Content className="modal file-view">
            <Dialog.Title className="text-xl wrap-anywhere pr-8 font-semibold">
              {label}
            </Dialog.Title>
            <Dialog.Description className="caption">
              {tr("Текст вложения для модели")}
            </Dialog.Description>
            <Dialog.Close
              className="icon absolute top-4 right-4"
              aria-label={tr("Закрыть")}
            >
              <X />
            </Dialog.Close>
            <pre className="whitespace-pre-wrap wrap-anywhere">{file.text}</pre>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {remove && (
        <button
          className="remove-image"
          onClick={remove}
          title={tr("Убрать файл")}
          aria-label={tr("Убрать файл") + " " + label}
        >
          <X />
        </button>
      )}
    </div>
  );
}

export function Attachments({
  files,
  removeFile,
  images,
  remove,
}: {
  files?: Attachment[];
  removeFile?: (index: number) => void;
  images?: string[];
  remove?: (index: number) => void;
}) {
  if (!images?.length && !files?.length) return null;
  return (
    <div className="attachments">
      {files?.map((file, i) => (
        <DocumentChip
          key={file.id}
          file={file}
          remove={removeFile ? () => removeFile(i) : undefined}
        />
      ))}
      {images?.map((url, i) => (
        <div className="attachment" key={i}>
          <ImagePreview url={url} label={tr("Вложение") + " " + (i + 1)} />
          {remove && (
            <button
              className="remove-image"
              aria-label={tr("Убрать изображение") + " " + (i + 1)}
              title={tr("Убрать изображение")}
              onClick={() => remove(i)}
            >
              <X />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
