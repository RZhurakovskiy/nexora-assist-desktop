export function address(input: string) {
  const text = input.trim();
  if (!text || /[\s\\]/.test(text)) return null;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(?=[:/?#]|$)/i.test(text);
  try {
    const url = new URL(
      /^https?:\/\//i.test(text)
        ? text
        : (local ? "http://" : "https://") + text,
    );
    if (
      !/^https?:$/.test(url.protocol) ||
      url.username ||
      url.password ||
      text.startsWith("/") ||
      (/^[a-z][a-z0-9+.-]*:/i.test(text) &&
        !/^https?:\/\//i.test(text) &&
        !/^[^:]+:\d+(?:[/?#]|$)/.test(text))
    )
      return null;
    return url;
  } catch {
    return null;
  }
}
