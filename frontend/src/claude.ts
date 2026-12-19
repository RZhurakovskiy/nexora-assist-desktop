import { create } from "zustand";
import type { Connection, HistoryEntry, Profile, Request } from "./stream";

export type Model = {
  id: string;
  kind: "text" | "video" | "image";
  vision?: boolean;
  tools?: boolean;
  fast?: boolean;
  fastFactor?: number;
  length?: boolean;
  temperature?: boolean;
  efforts?: string[];
  sizes?: string[];
  seconds?: string[];
  token_multiplier?: number;
};
export type Options = {
  effort?: string;
  fast?: boolean;
  max?: number;
  temperature?: number | null;
};
export type Usage = {
  charged?: number;
  estimated?: boolean;
  byModel?: Record<string, number>;
  spent: number;
  size: number;
  remaining: number | null;
  verified: boolean;
  updated: number;
};
export type ClaudeProfile = Profile & {
  address: string;
  protocol?: "anthropic" | "openai";
  offline?: boolean;
  models?: Model[];
  selected?: string;
  study?: string;
  settings?: Record<string, Options>;
  sources?: Record<string, string>;
  model: string;
  bearer: boolean;
  usage: Usage;
  rates: Record<string, number>;
};
export type Form = Pick<
  ClaudeProfile,
  "id" | "name" | "address" | "model" | "bearer" | "protocol"
> & { key: string };
export type Adjustment = {
  model: string;
  size: number;
  remaining: number | null;
  rate: number;
  reset: boolean;
};
export type ClaudeAPI = {
  List(): Promise<ClaudeProfile[]>;
  RefreshCatalog(id: string): Promise<void>;
  Discover(form: Form): Promise<{ models: Model[]; usage: Usage }>;
  Logout(id: string, confirmed: boolean): Promise<void>;
  Select(
    id: string,
    local: number,
    model: string,
    options: Options,
    study: string,
  ): Promise<void>;
  Folder(id: string, local: number): Promise<string>;
  Decide(
    id: string,
    task: string,
    token: string,
    allow: boolean,
  ): Promise<void>;
  Pending(id: string, local: number, model: string): Promise<string>;
  Media(id: string, file: string): Promise<string>;
  Save(form: Form): Promise<ClaudeProfile>;
  Check(form: Form): Promise<Usage>;
  RenameProfile(id: string, name: string): Promise<void>;
  Adjust(id: string, adjustment: Adjustment): Promise<ClaudeProfile>;
  Read(id: string, conversation: string, local: number): Promise<Connection>;
  Browse(
    id: string,
    archive: boolean,
  ): Promise<{ sources: Profile[]; threads: HistoryEntry[]; next: string }>;
  Change(
    id: string,
    conversation: string,
    local: number,
    action: string,
    confirmed: boolean,
  ): Promise<number[]>;
  Start(id: string, request: Request): Promise<void>;
  Cancel(id: string, task: string): Promise<void>;
};
export const isClaude = (id: string) => id.startsWith("claude-");
export function modelLabel(id: string) {
  return id.replace(
    /^claude-(haiku|sonnet|opus|fable)-(\d+)(?:-(\d))?(?:-\d{8})?$/i,
    (_, family: string, major: string, minor?: string) =>
      "Claude " +
      family[0].toUpperCase() +
      family.slice(1) +
      " " +
      major +
      (minor ? "." + minor : ""),
  );
}
export const claudeAPI = () => window.go?.claude?.Service;
export const useClaude = create<{ profiles: ClaudeProfile[]; error: boolean }>(
  () => ({ profiles: [], error: false }),
);
let generation = 0;
export async function loadClaude() {
  const api = claudeAPI();
  if (!api) return [];
  const version = ++generation;
  try {
    const profiles = await api.List();
    if (version === generation) useClaude.setState({ profiles, error: false });
    return profiles;
  } catch {
    if (version === generation) useClaude.setState({ error: true });
    return useClaude.getState().profiles;
  }
}
export function updateClaude(p: ClaudeProfile) {
  generation++;
  useClaude.setState(({ profiles }) => ({
    profiles: profiles.some((v) => v.id === p.id)
      ? profiles.map((v) => (v.id === p.id ? p : v))
      : [...profiles, p],
  }));
}
export function formFor(p: ClaudeProfile): Form {
  const { id, name, address, model, bearer } = p;
  return {
    id,
    name,
    address,
    model,
    bearer,
    protocol: p.protocol ?? "anthropic",
    key: "",
  };
}

export function family(id: string) {
  const key = id.split("/").at(-1)?.toLowerCase() ?? "";
  if (/^(gpt[-.]?|o[134]\b)/.test(key)) return "GPT";
  return (
    [
      "Claude",
      "Gemini",
      "DeepSeek",
      "Kimi",
      "Qwen",
      "Grok",
      "GLM",
      "Mistral",
      "Llama",
      "MiniMax",
      "Nemotron",
      "Muse",
      "MiMo",
      "Composer",
      "Step",
    ].find((name) => key.startsWith(name.toLowerCase())) ?? "API"
  );
}
export function catalog(p: ClaudeProfile) {
  const models = [...(p.models ?? [])];
  if (!models.some((m) => m.id === p.model)) {
    const claude = family(p.model) === "Claude" && p.protocol !== "openai";
    const gpt = p.protocol === "openai" && /^gpt-[45]/i.test(p.model);
    models.push({
      id: p.model,
      kind: "text",
      length: true,
      tools: claude || gpt,
      vision: claude || gpt,
      temperature: gpt && /^gpt-4/i.test(p.model),
      efforts:
        gpt && /^gpt-5/i.test(p.model) ? ["low", "medium", "high"] : undefined,
    });
  }
  return models;
}
export function spec(p: ClaudeProfile, id?: string) {
  return catalog(p).find((m) => m.id === (id || p.model)) ?? catalog(p)[0];
}
