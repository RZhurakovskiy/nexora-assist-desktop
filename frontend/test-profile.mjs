// Только верхнее окно приложения. Вложенные сайты не получают мост Go.
export function testProfile() {
  if (window !== window.top) return;
  const id = "local-test";
  const listeners = new Set();
  window.runtime = {
    EventsOn: (_, fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  window.go = {
    profiles: {
      Startup: {
        Active: async () => id,
        Appearance: async () => ({ theme: "system" }),
        CountryEnabled: async () => false,
        NotificationsEnabled: async () => false,
        Notes: async () => [],
      },
    },
    codex: {
      Accounts: {
        Start: async (_, req) => {
          for (const emit of listeners) {
            const part = { ...req, kind: "delta", text: "Готово", seq: 1 };
            emit(part);
            emit(part);
            emit({ ...req, kind: "completed", seq: 2 });
          }
        },
        List: async () => [{ id, name: "Проверка" }],
        Connect: async () => ({ profileId: id, model: "test", messages: [] }),
      },
    },
  };
}
