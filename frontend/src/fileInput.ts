import { tr } from "./i18n";
import type { Attachment } from "./shared/contracts";

const textLimit = 128 * 1024;
const encodedSize = (s: string) => new TextEncoder().encode(s).length;
const bytesOf = (files: Attachment[]) =>
  files.reduce((n, f) => n + encodedSize(f.text ?? ""), 0);

function dataUrl(file: File) {
  return new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = reader.onabort = () =>
      fail(new Error(tr("Не удалось прочитать изображение")));
    reader.readAsDataURL(file);
  });
}

async function readFile(file: File) {
  const name = file.name.replace(/[\\/:\x00-\x1f\x7f]/g, "_");
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (!file.size) throw Error(tr("Пустой файл"));
  if (file.size > 16 * 1024 * 1024) throw Error(tr("Документ больше 16 МБ"));
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = "";
  if (["docx", "xlsx", "pptx", "pdf"].includes(ext)) {
    try {
      const docs = await import("./fileDocuments");
      text = await docs.extract(bytes, ext, textLimit);
    } catch {
      throw Error(
        tr("Не удалось извлечь текст. Проверьте формат и защиту документа."),
      );
    }
  } else {
    try {
      const enc =
        bytes[0] === 255 && bytes[1] === 254
          ? "utf-16le"
          : bytes[0] === 254 && bytes[1] === 255
            ? "utf-16be"
            : "utf-8";
      text = new TextDecoder(enc, { fatal: true }).decode(bytes);
      if (/[\x00-\x08\x0b\x0e-\x1f]/.test(text)) throw Error();
    } catch {
      throw Error(
        tr(
          "Поддерживаются текст, код, PDF, DOCX, XLSX, PPTX, PNG, JPEG и WebP.",
        ),
      );
    }
  }
  if (!text.trim())
    throw Error(
      tr("В файле нет доступного текста. Для скана приложите изображение."),
    );
  return {
    id: crypto.getRandomValues(new Uint32Array(4)).join("-"),
    name,
    mimeType: file.type || "text/plain",
    size: file.size,
    text,
  };
}

export async function readSelection(
  selection: File[],
  draft: { images?: string[]; files?: Attachment[] },
  vision: boolean,
) {
  if (
    selection.length +
      (draft.images?.length ?? 0) +
      (draft.files?.length ?? 0) >
    4
  )
    throw Error(tr("К одному сообщению можно прикрепить до четырёх файлов."));
  const images: string[] = [],
    files: Attachment[] = [];
  let total = bytesOf(draft.files ?? []);
  for (const file of selection) {
    try {
      if (["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
        if (!vision)
          throw Error(tr("Модель не поддерживает анализ изображений."));
        if (file.size > 3145728 || !file.size)
          throw Error(tr("До четырёх PNG, JPEG или WebP по 3 МБ"));
        images.push(await dataUrl(file));
      } else {
        const attachment = await readFile(file);
        total += encodedSize(attachment.text);
        if (total > textLimit)
          throw Error(
            tr(
              "В документах больше 128 КБ текста. Прикрепите меньший фрагмент.",
            ),
          );
        files.push(attachment);
      }
    } catch (e) {
      throw Error(
        file.name +
          " · " +
          (e instanceof Error ? e.message : tr("Не удалось открыть файл")),
      );
    }
  }
  return { images, files };
}
