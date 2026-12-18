(async () => {
  const q = (s) => document.querySelector(s);
  const text = (s) => q(s)?.textContent.trim();
  const wait = async (f, what) => {
    for (let i = 0; i < 240; i++) {
      const value = f();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(what + " | " + document.body.innerText.slice(-1000));
  };
  const click = async (s) => (await wait(() => q(s + ":enabled"), s)).click();
  const button = async (label) =>
    (
      await wait(
        () =>
          Array.from(document.querySelectorAll("button:enabled")).find(
            (b) => b.textContent.trim() === label,
          ),
        label,
      )
    ).click();
  const send = async (message) => {
    const box = await wait(() => q(".composer textarea:enabled"), "Поле ввода");
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    ).set.call(box, message);
    box.dispatchEvent(new Event("input", { bubbles: true }));
    await click(".send");
  };
  const folder = () => text(".project-folder span");
  const notice = () => text(".detected-project strong");
  const completed = async (n) =>
    wait(
      () =>
        document.body.innerText.split("local answer").length === n + 1 &&
        q(".project-folder:enabled"),
      "Ответ " + n,
    );
  const review = async () => {
    const drawer = await wait(() => q(".review-drawer"), "Просмотр изменений");
    if (
      drawer.offsetWidth !== innerWidth ||
      drawer.offsetHeight !== innerHeight
    )
      throw Error("Изменения не занимают всё окно");
    for (const [name, value] of [
      ["index.html", "mini"],
      ["style.css", "red"],
    ]) {
      await click('.rv-tree button[title="' + name + '"]');
      await wait(() => text(".rv-code")?.includes(value), name);
      if (q(".rv-range button, .rv-foot button:last-child:enabled"))
        throw Error("Доступен откат без Git");
    }
  };
  const close = async () => {
    await click('[aria-label="Закрыть изменения"]');
    await wait(() => !q(".rv-top"), "Закрытие");
  };
  const prompt = "Создай папку на рабочем столе и сверстай мини-сайт";
  await wait(
    () => folder() || document.body.innerText.includes("Войти через ChatGPT"),
    "Профиль",
  );
  if (!folder()) await button("Войти через ChatGPT");
  await wait(() => folder() === "Папка профиля", "Начальная папка");
  await send(prompt);
  await wait(
    () => notice() === "Найден проект Mini Site",
    "Поиск во время ответа",
  );
  if (folder() !== "Папка профиля")
    throw Error("Папка сменилась до завершения ответа");
  await click(".review-trigger");
  await review();
  await close();
  window.runtime.EventsEmit("review-test", "pending");
  await completed(1);
  const promptText = q(".user p");
  if (
    typeof window.runtime.ClipboardSetText !== "function" ||
    !q('button[aria-label="Копировать сообщение"]') ||
    !q('button[aria-label="Копировать ответ"]') ||
    getComputedStyle(promptText, "::selection").backgroundColor ===
      getComputedStyle(promptText.closest(".user")).backgroundColor
  )
    throw Error("Недоступно копирование или не видно выделение текста");
  await wait(
    () => notice() === "Подключён проект Mini Site" && folder() === "Mini Site",
    "Автоподключение",
  );
  await click(".review-trigger");
  await review();
  await button("Последний ответ");
  await review();
  await close();
  await send("Проверь рабочую папку");
  await completed(2);
  await click(".detected-project button");
  await wait(
    () =>
      folder() === "Папка профиля" && document.body.innerText.includes(prompt),
    "Отмена",
  );
  await send("Создай сайт NextSite");
  await completed(3);
  await wait(
    () => notice() === "Проект подключён в папке профиля",
    "Распознавание корня проекта",
  );
  if (
    folder() !== "Папка профиля" ||
    q(".detected-project button[title$='pages']")
  )
    throw Error("Папка страниц принята за проект");
  await click(".review-trigger");
  await button("Последний ответ");
  await click('.rv-tree button[title="pages/index.js"]');
  await wait(() => text(".rv-code")?.includes("Home"), "Страница NextSite");
  if (
    q(".rv-tree button[title*='Mini Site']") ||
    q(".rv-tree button[title*='Desktop/']")
  )
    throw Error("В правках есть посторонние проекты");
  await close();
  await button("Скрыть");
  await wait(() => !notice(), "Закрытие уведомления");
  await send("Проверь корень NextSite");
  await completed(4);
  await send("Создай два сайта");
  await completed(5);
  await button("Папка профиля / Second");
  await wait(() => folder() === "Second", "Выбор");
  await click(".project-launch");
  await completed(6);
  await click(".project-folder");
  await wait(() => folder() !== "Second" && !!folder(), "Ручной выбор");
  const manual = folder();
  await click(".review-trigger");
  await wait(
    () => document.querySelectorAll(".rv-hunk").length === 2,
    "Два участка",
  );
  await button("Откатить участок");
  await button("Отмена");
  await button("Откатить участок");
  await button("Подтвердить откат");
  await wait(
    () =>
      document.querySelectorAll(".rv-hunk").length === 1 &&
      text(".rv-code").includes("end"),
    "Откат участка",
  );
  await button("Откатить файл");
  await button("Подтвердить откат");
  await wait(() => !q(".rv-hunk") && !q(".rv-tree button"), "Откат файла");
  await close();
  await send("Создай дочернюю папку с сайтом");
  await completed(1);
  if (folder() !== manual || notice()) throw Error("Сменилась выбранная папка");
  const file = q('.composer input[type="file"]');
  const transfer = new DataTransfer();
  const blob = await new Promise((resolve) =>
    document.createElement("canvas").toBlob(resolve),
  );
  transfer.items.add(new File([blob], "screen.png", { type: "image/png" }));
  file.files = transfer.files;
  file.dispatchEvent(new Event("change", { bubbles: true }));
  await click(".send");
  await completed(2);
  if (!q(".user .attachment") || !q(".question-card .question-send:disabled"))
    throw Error("Снимок без подписи или вопрос не отображается");
  await click(".question-option");
  await button("Далее");
  const name = q(".question-card textarea");
  Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  ).set.call(name, "Ракурс");
  name.dispatchEvent(new Event("input", { bubbles: true }));
  await button("Отправить ответ");
  await wait(
    () => text(".question-top")?.includes("Жду вашего ответа"),
    "Вопрос с ожиданием",
  );
  if (
    !q(".send:disabled") ||
    !q(".stop:enabled") ||
    text(".question-option small") !== "Белый фон"
  )
    throw Error("Нет описания выбора или неверное состояние кнопок");
  await click(".question-option");
  await button("Далее");
  const custom = q(".question-card textarea");
  Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  ).set.call(custom, "Галерея");
  custom.dispatchEvent(new Event("input", { bubbles: true }));
  await button("Отправить ответ");
  await completed(3);
  if (
    !Array.from(document.querySelectorAll(".question-past")).some(
      (el) =>
        el.textContent.includes("Галерея") &&
        el.textContent.includes("Светлые"),
    ) ||
    q(".addition-receipt")
  )
    throw Error("Ответ на обязательный вопрос не доставлен отдельно");
  if (!q(".question-past") || !document.body.innerText.includes("Ракурс"))
    throw Error("Решение не появилось в беседе");
  await click('.thread-menu[aria-label*="Создай дочернюю папку"]');
  await button("В архив");
  await wait(() => !q(".thread-actions") && !q(".thread-menu"), "Архивация");
  await button("Чат");
  await wait(() => q('.mode-switch[data-mode="chat"]'), "Переход в чат");
  await button("Настройки");
  await button("Архив бесед");
  await wait(() => text(".history-folder") === manual, "Проект из архива");
  await click(".archive-tabs button:nth-child(2)");
  await wait(() => !q(".history-name"), "Только обычные чаты");
  await click(".archive-tabs button:last-child");
  await click(".history-name");
  await wait(
    () => text(".history-preview")?.includes("Создай дочернюю папку"),
    "Чтение архива",
  );
  if (text(".history").includes("В архив"))
    throw Error("В архиве снова предлагается архивация");
  await button("Восстановить");
  await wait(
    () => text('.history [role="status"]')?.includes("Nexora Code"),
    "Уведомление о восстановлении в Nexora Code",
  );
  if (!q('.mode-switch[data-mode="chat"]') || q(".thread-menu"))
    throw Error("Беседа Nexora Code появилась в режиме чата");
  await click('.history [aria-label="Закрыть"]');
  await button("Nexora Code");
  await wait(
    () => !!q('.thread-menu[aria-label*="Создай дочернюю папку"]'),
    "Возврат беседы в боковую панель",
  );
  await click(".thread-item:has(.thread-menu) .row");
  await completed(3);
  if (folder() !== manual) throw Error("После восстановления сменилась папка");
  window.runtime.EventsEmit("review-test", "done");
})().catch((err) => window.runtime.EventsEmit("review-test", String(err)));
