(async () => {
  const emit = (msg) => window.runtime.EventsEmit("panel-test", msg);
  const reports = new Set();
  window.runtime.EventsOn("panel-report", (name) => reports.add(name));
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const q = (s) => document.querySelector(s);
  const button = (name) => q('[aria-label="' + name + '"]');
  const field = () => q(".address input");
  const wait = async (test, what) => {
    for (let n = 0; n < 100; n++) {
      if (await test()) return;
      await pause(100);
    }
    throw Error(what + " " + q("[role=alert]")?.textContent);
  };
  const bounds = () => {
    const { x, y, width, height } = q(".browser-page").getBoundingClientRect();
    return { x, y, width, height, scale: devicePixelRatio };
  };
  const owner =
    (await window.go.profiles.Startup.Active()) ||
    (await window.go.codex.Accounts.List())[0].id;
  const command = (action, profile = owner, url = "") =>
    window.go.browser.Service.Command({
      action,
      profile,
      url,
      bounds: bounds(),
    });
  const loaded = async (url) => {
    const s = await command("status");
    return (
      s.visible &&
      !s.loading &&
      !s.error &&
      s.url === url &&
      field().value === url
    );
  };
  const open = async (url) => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(field(), url);
    field().dispatchEvent(new Event("input", { bubbles: true }));
    await pause(100);
    button("Открыть").click();
    await wait(() => loaded(url), url);
    if (url.startsWith("BASE")) {
      await wait(() => reports.has(new URL(url).pathname), "page report");
    }
  };
  const modal = async () => {
    emit(
      "screen " +
        window.screenX +
        " scale " +
        devicePixelRatio +
        " bounds " +
        JSON.stringify(bounds()),
    );
    const compact = !q("aside");
    if (compact) {
      button("Боковая панель").click();
      await wait(() => q("aside"), "menu");
    }
    Array.from(document.querySelectorAll("aside button"))
      .find((el) => el.textContent.includes("Настройки"))
      .click();
    await wait(
      async () => q("[role=dialog]") && !(await command("status")).visible,
      "overlay",
    );
    const options = Array.from(document.querySelectorAll(".theme-option"));
    const initial = options.find(
      (option) => option.getAttribute("aria-pressed") === "true",
    );
    const saved = localStorage.getItem("theme");
    try {
      for (const [index, color] of [
        [1, "light"],
        [2, "dark"],
        [
          0,
          matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
        ],
      ]) {
        options[index].click();
        await wait(
          () =>
            options[index].getAttribute("aria-pressed") === "true" &&
            document.documentElement.dataset.palette === color,
          "theme " + color,
        );
      }
    } finally {
      initial.click();
      if (saved === null) localStorage.removeItem("theme");
    }
    const target = button("Закрыть");
    const box = target.getBoundingClientRect();
    document
      .elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      .closest("button")
      .click();
    if (compact) {
      await wait(() => !q("[role=dialog]"), "dialog closed");
      button("Скрыть панель").click();
    }
    await wait(
      async () =>
        !q("[role=dialog]") &&
        (await command("status")).visible &&
        (document.activeElement === field() ||
          document.activeElement.matches('aside [aria-haspopup="dialog"]')),
      "focus",
    );
  };
  try {
    await wait(() => q("main .new"), "login");
    if (MISSING_ENGINE) {
      q("main .new").click();
      await wait(
        () => q("[role=alert]")?.textContent.includes("engine"),
        "missing engine",
      );
    }
    // В окне теста браузера доступ к реальному аккаунту не нужен.
    window.go.codex.Accounts.Connect = async () => ({
      profileId: owner,
      model: "test",
      messages: [],
    });
    await wait(() => q("main .new"), "retry");
    q("main .new").click();
    await wait(() => q("textarea"), "composer");
    const composer = q("textarea");
    const appearance = await window.go.profiles.Startup.Appearance();
    const preference = localStorage.getItem("theme") ?? appearance.theme;
    if (
      document.documentElement.dataset.font !== appearance.font ||
      (preference !== "system" &&
        document.documentElement.dataset.palette !== preference)
    )
      throw Error("profile appearance");
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    ).set.call(composer, "draft check");
    composer.dispatchEvent(new Event("input", { bubbles: true }));
    await pause(100);
    if (composer.value !== "draft check") throw Error("lost draft");
    q(".browser-launch").click();
    await pause(300);
    await open("BASE/one");
    await modal();
    emit("move");
    await pause(800);
    await modal();
    await open("BASE/two");
    button("Назад").click();
    await wait(
      async () => (await loaded("BASE/one")) && !button("Вперёд").disabled,
      "back",
    );
    button("Вперёд").click();
    await wait(() => loaded("BASE/two"), "forward");
    await pause(600);
    button("Обновить").click();
    await wait(() => reports.has("reload"), "reload report");
    await wait(() => loaded("BASE/two"), "reload");
    emit("return");
    await open("https://example.com/");
    await command("open", "Demo", "BASE/other");
    await wait(
      () => reports.has("/other") && reports.has("denied"),
      "profile report",
    );
    await wait(
      async () => (await command("status", "Demo")).downloadBlocked,
      "download",
    );
    const next = await command("status", "Demo");
    if (
      (await command("status")).visible ||
      !next.visible ||
      next.url !== "BASE/other" ||
      next.back
    )
      throw Error("profile");
    await command("close", "Demo");
    button("Закрыть браузер").click();
    await wait(() => q(".browser-launch"), "close");
    if (q("textarea").value !== "draft check") throw Error("draft");
    emit("done");
  } catch (e) {
    emit(String(e));
  }
})();
