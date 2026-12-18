import { create } from "zustand";
import type { Connection, HistoryEntry, Profile, Request } from "./stream";

export type Usage = {
  spent: number;
  size: number;
  remaining: number | null;
  verified: boolean;
  updated: number;
};
export type ClaudeProfile = Profile & {
  address: string;
  model: string;
  bearer: boolean;
  usage: Usage;
  rates: Record<string, number>;
};
export type Form = Omit<ClaudeProfile, "usage" | "rates"> & { key: string };
export type Adjustment = {
  size: number;
  remaining: number | null;
  rate: number;
  reset: boolean;
};
export type ClaudeAPI = {
  List(): Promise<ClaudeProfile[]>;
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
  return { id, name, address, model, bearer, key: "" };
}
