import * as Dialog from "@radix-ui/react-dialog";
import { Download, Minimize2, X, ZoomIn } from "lucide-react";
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
        aria-label={"Открыть · " + label}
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
                aria-label="Скачать снимок"
                title="Скачать снимок"
              >
                <Download />
              </a>
            )}
            <button
              className="icon"
              aria-label={zoom ? "Вписать в окно" : "Исходный размер"}
              title={zoom ? "Вписать в окно" : "Исходный размер"}
              onClick={() => setZoom(!zoom)}
            >
              {zoom ? <Minimize2 /> : <ZoomIn />}
            </button>
            <Dialog.Close className="icon" aria-label="Закрыть просмотр">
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

export function Attachments({
  images,
  remove,
}: {
  images?: string[];
  remove?: (index: number) => void;
}) {
  if (!images?.length) return null;
  return (
    <div className="attachments">
      {images.map((url, i) => (
        <div className="attachment" key={i}>
          <ImagePreview url={url} label={"Вложение " + (i + 1)} />
          {remove && (
            <button
              className="remove-image"
              aria-label={"Убрать изображение " + (i + 1)}
              title="Убрать изображение"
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
