import { expect, test } from "vitest";
import { address, localPreview } from "./address";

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

test("для запуска подходит только локальный адрес с портом", () => {
  expect(localPreview("Local: http://localhost:5173/")).toBe(
    "http://localhost:5173/",
  );
  expect(localPreview("http://127.0.0.1:8080/app?q=2")).toContain("/app?q=2");
  expect(localPreview("([::1]:8000)")).toBe("http://[::1]:8000/");
  for (const value of [
    "https://localhost.example:80",
    "http://localhost:4000@example.org",
    "localhost:0",
    "localhost:99999",
    "https://example.com/localhost:8080",
    "http://127.0.0.1:42.evil",
  ])
    expect(localPreview(value)).toBeUndefined();
});
