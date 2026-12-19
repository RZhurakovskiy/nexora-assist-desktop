import { Updates } from "./Updates";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import {
  ArrowLeft,
  Archive,
  Check,
  ChevronRight,
  CircleUserRound,
  Globe,
  Laptop,
  Moon,
  Palette,
  Settings2,
  Sun,
} from "lucide-react";
import { tr } from "./i18n";
import { About, ProfileName } from "./Appearance";
import { LanguageSettings } from "./LanguageSettings";
import { IntegrationSettings } from "./Integrations";
import { Network } from "./Network";
import { Notes } from "./Notes";
import { DisplaySettings, SystemSettings } from "./SystemSettings";
import type { Theme } from "./theme";

type Props = {
  owner: string;
  name: string;
  rename: (name: string) => void;
  theme: Theme;
  choose: (theme: Theme) => void;
  close: () => void;
  memory: boolean;
  archive?: () => void;
  integrations?: () => void;
  pending: boolean;
};

export function SettingsPage({
  owner,
  name,
  rename,
  theme,
  choose,
  close,
  memory,
  archive,
  integrations,
  pending,
}: Props) {
  const sections = [
    ["general", tr("Общие"), Settings2],
    ["appearance", tr("Оформление"), Palette],
    ["profile", tr("Профиль"), CircleUserRound],
    ["network", tr("Сеть"), Globe],
    ["updates", tr("Обновления"), RefreshCw],
  ] as const;
  const [section, select] = useState<(typeof sections)[number][0]>("general");
  return (
    <div className="settings-page">
      <nav aria-label={tr("Настройки")}>
        <button autoFocus className="row settings-back" onClick={close}>
          <ArrowLeft />
          {tr("Назад")}
        </button>
        <h1>{tr("Настройки")}</h1>
        {sections.map(([id, label, Icon]) => (
          <button
            key={id}
            className="row"
            aria-label={label}
            aria-current={section === id ? "page" : undefined}
            onClick={() => select(id)}
          >
            <Icon />
            {label}
          </button>
        ))}
        {(archive || integrations) && <hr />}
        {archive && (
          <button
            className="row archive-settings"
            disabled={pending}
            onClick={archive}
          >
            <Archive />
            {tr("Архив бесед")}
            <ChevronRight className="ml-auto" />
          </button>
        )}
        {integrations && <IntegrationSettings onClick={integrations} />}
      </nav>
      <main>
        {sections.map(([id, label]) => (
          <section
            key={id}
            hidden={id !== section}
            className="settings-section"
            aria-label={label}
          >
            <div className="settings-body">
              <h2>{label}</h2>
              {id === "updates" && section === id && <Updates />}
              {id === "general" && (
                <>
                  <LanguageSettings />
                  <SystemSettings />
                  <About />
                </>
              )}
              {id === "appearance" && (
                <>
                  <h3>{tr("Тема")}</h3>
                  <div className="themes">
                    {(
                      [
                        ["system", tr("Системная"), Laptop],
                        ["light", tr("Светлая"), Sun],
                        ["dark", tr("Тёмная"), Moon],
                        ["graphite", "Graphite", Moon],
                        ["midnight", "Midnight", Moon],
                        ["oled", "OLED", Moon],
                      ] as const
                    ).map(([value, label, Icon]) => (
                      <button
                        key={value}
                        className="theme-option"
                        aria-pressed={theme === value}
                        onClick={() => choose(value)}
                      >
                        <span className="swatch" aria-hidden="true">
                          {(value === "system"
                            ? ["light", "dark"]
                            : [value]
                          ).map((palette) => (
                            <span
                              key={palette}
                              data-palette={palette}
                              className="mini-chat"
                            >
                              <i />
                              <i />
                              <i />
                            </span>
                          ))}
                          {theme === value && <Check />}
                        </span>
                        <span className="theme-name">
                          <Icon />
                          {label}
                        </span>
                      </button>
                    ))}
                  </div>

                  <DisplaySettings />
                </>
              )}
              {id === "profile" && (
                <>
                  <ProfileName
                    key={owner}
                    id={owner}
                    name={name}
                    rename={rename}
                  />
                  {memory && <Notes />}
                </>
              )}
              {id === "network" && <Network />}
            </div>
          </section>
        ))}
      </main>
    </div>
  );
}
