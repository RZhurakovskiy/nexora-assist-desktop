// Контракт интерфейса. В нём нет параметров запуска, ключей и путей профиля.
export type Profile = { id: string; name: string };
export type Conversation = {
  id: number;
  profileId: string;
  messages: Message[];
};
export type Attachment = {
  text?: string;
  id: string;
  name: string;
  mimeType: string;
  size: number;
};
export type Question = {
  title: string;
  options?: string[];
  descriptions?: string[];
};
export type DocumentRef = { id: string; name: string; path: string };
export type GeneratedImage = {
  owner?: string;
  kind?: string;
  id: string;
  status: "running" | "ready" | "failed" | "unavailable";
  url?: string;
};
export type Message = {
  generated?: GeneratedImage[];
  diff?: string;
  limitError?: string;
  documents?: DocumentRef[];
  questions?: Question[];
  requiresAnswer?: boolean;
  questionState?: "sending" | "sent" | "failed" | "closed";
  acceptedAdditions?: number;
  duration?: number;
  actions?: string[];
  images?: string[];
  id: string;
  role: "user" | "assistant";
  text: string;
  attachments: Attachment[];
};
export type Task = {
  id: string;
  threadId: number;
  status: "running" | "cancelled" | "completed" | "failed";
  error?: ChatError;
};
export type Permission = {
  id: string;
  taskId: string;
  description: string;
  decision: "pending" | "allowOnce" | "deny";
};
export type ChatError = {
  code: "invalid_input" | "disconnected" | "unavailable" | "limit";
  message: string;
};
