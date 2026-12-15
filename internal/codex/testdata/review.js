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
  await send("Создай два сайта");
  await completed(3);
  await click('.detected-project button[title$="Second"]');
  await wait(() => folder() === "Second", "Выбор");
  await click(".project-launch");
  await completed(4);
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
  window.runtime.EventsEmit("review-test", "done");
})().catch((err) => window.runtime.EventsEmit("review-test", String(err)));
