import { useEffect, useState } from "react";
export function Notes() {
  const api = window.go?.profiles?.Startup;
  const [notes, set] = useState<string[]>();
  const [text, edit] = useState("");
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  useEffect(() => {
    api
      ?.Notes()
      .then(set)
      .catch(() => warn("Не удалось прочитать заметки"));
  }, [api]);
  async function save(next: string[]) {
    if (!api || busy) return;
    wait(true);
    try {
      await api.SaveNotes(next);
      set(next);
      if (next.length > (notes?.length ?? 0)) edit("");
      warn("");
    } catch {
      warn("Изменения не сохранены");
    } finally {
      wait(false);
    }
  }
  return (
    <details className="mt-4">
      <summary>Общие заметки</summary>
      <p className="caption">
        Добавляются к новым запросам всех профилей. Удаление не меняет уже
        отправленные сообщения.
      </p>
      {error && <p role="alert">{error}</p>}
      {notes && (
        <fieldset disabled={busy}>
          {notes.map((n, i) => (
            <div className="flex items-center gap-2 my-2" key={i}>
              <p className="flex-1 wrap-anywhere whitespace-pre-wrap">{n}</p>
              <button
                onClick={() => void save(notes.filter((_, j) => i !== j))}
              >
                Удалить
              </button>
            </div>
          ))}
          <textarea
            className="w-full border rounded p-2"
            aria-label="Новая заметка"
            value={text}
            maxLength={4000}
            onChange={(e) => edit(e.target.value)}
          />
          <button
            className="row new"
            disabled={!text.trim()}
            onClick={() => void save([...notes, text.trim()])}
          >
            Добавить заметку
          </button>
        </fieldset>
      )}
    </details>
  );
}
