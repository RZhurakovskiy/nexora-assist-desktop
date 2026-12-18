import { it, expect } from "vitest";
import { serialize, transcript } from "./ExportChat";
const msg = {
  id: "1",
  role: "user" as const,
  text: "Привет!",
  attachments: [],
};
const thread = {
  profileId: "p",
  id: 2,
  cursor: "a",
  messages: [
    {
      ...msg,
      role: "assistant" as const,
      text: "Здравствуйте",
      actions: ["test"],
      images: ["data:"],
    },
  ],
};
it("saves only the open conversation in chronological order", async () => {
  const entries = await transcript(thread, async (id, cursor) => {
    expect(id).toBe(2);
    return {
      profileId: "p",
      messages: [{ ...msg, text: cursor === "a" ? "вторая" : "первая" }],
      nextCursor: cursor === "a" ? "b" : "",
    };
  });
  expect(serialize(entries, "txt")).toBe(
    "Вы\nпервая\n\nВы\nвторая\n\nNexora Assistant\nЗдравствуйте\n[Изображений: 1]\n",
  );
  expect(JSON.parse(serialize(entries, "json")).messages).toEqual([
    { role: "user", text: "первая" },
    { role: "user", text: "вторая" },
    { role: "assistant", text: "Здравствуйте", imageCount: 1 },
  ]);
});
it("aborts on wrong profile or repeated cursor", async () => {
  for (const profileId of ["q", "p"])
    await expect(
      transcript(thread, async () => ({
        profileId,
        nextCursor: "a",
        messages: [msg],
      })),
    ).rejects.toThrow();
});
