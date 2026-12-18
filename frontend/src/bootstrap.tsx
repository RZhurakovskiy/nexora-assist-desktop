import { tr, syncLanguage } from "./i18n";
import { loadClaude } from "./claude";
import { restoreProfiles, signedOut, watchLimits } from "./sessions";
import { loadDisplay } from "./display";
import { createRoot } from "react-dom/client";
import { App } from "./main";
import { useChat } from "./store";
import { TitleBar } from "./TitleBar";
import "./styles.css";

syncLanguage();
const bar = document.createElement("div");
document.body.prepend(bar);
createRoot(bar).render(<TitleBar />);

async function mount() {
  const startup = window.go?.profiles?.Startup;
  const [profileId, appearance, profiles = [], claude] = await Promise.all([
    startup?.Active(),
    startup?.Appearance(),
    window.go?.codex?.Accounts?.List(),
    loadClaude(),
  ]);
  loadDisplay(appearance);
  const state = useChat.getState();
  const saved = localStorage.getItem("nexora.activeProfile");
  const blank = !profileId && profiles.length === 1 ? profiles[0].id : "";
  const available = [...profiles.filter((p) => p.id !== blank), ...claude];
  const owner =
    (claude.length && available.find((p) => p.id === saved)?.id) ||
    (!profileId && claude[0]?.id) ||
    profiles.find((p) => p.id === profileId)?.id ||
    profiles[0]?.id ||
    profileId;
  if (owner) state.update(state.active, (t) => ({ ...t, profileId: owner }));
  const off = watchLimits();
  if (import.meta.hot) import.meta.hot.dispose(() => off?.());
  if (owner) {
    if (blank) signedOut(blank);
    if (profileId || available.length)
      void restoreProfiles([
        owner,
        ...available.map((p) => p.id).filter((id) => id !== owner),
      ]);
    else signedOut(owner);
  }
  createRoot(document.getElementById("root")!).render(
    <App
      profiles={profiles}
      blank={blank}
      initialTheme={appearance?.theme ?? "system"}
    />,
  );
}

void mount().catch(() => {
  document.getElementById("root")!.textContent = tr(
    "Не удалось загрузить профили. Перезапустите приложение.",
  );
});
