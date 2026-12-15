import { createRoot } from "react-dom/client";
import { App } from "./main";
import { useChat } from "./store";
import "./styles.css";

async function mount() {
  const startup = window.go?.profiles?.Startup;
  const [profileId, appearance, profiles = []] = await Promise.all([
    startup?.Active(),
    startup?.Appearance(),
    window.go?.codex?.Accounts?.List(),
  ]);
  document.documentElement.dataset.font = appearance?.font ?? "sans";
  const state = useChat.getState();
  const owner = profileId || profiles[0]?.id;
  if (owner) state.update(state.active, (t) => ({ ...t, profileId: owner }));
  createRoot(document.getElementById("root")!).render(
    <App
      restore={!!profileId || profiles.length > 1}
      profiles={profiles}
      initialTheme={appearance?.theme ?? "system"}
    />,
  );
}

void mount().catch(() => {
  document.getElementById("root")!.textContent =
    "Не удалось загрузить профили. Перезапустите приложение.";
});
