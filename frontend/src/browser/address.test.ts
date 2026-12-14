import { expect, test } from "vitest";
import { address } from "./address";

test("адресная строка отклоняет учётные данные и посторонние схемы", () => {
  for (const raw of [
    "https://name:password@example.com",
    "name@example.com",
    "javascript:void(0)",
    "file:///test",
    "data:text/plain,x",
    "ftp://example.com",
  ]) {
    expect(address(raw)).toBeNull();
  }
  expect(address("localhost:5173")?.href).toBe("http://localhost:5173/");
  expect(address("example.com")?.href).toBe("https://example.com/");
});
