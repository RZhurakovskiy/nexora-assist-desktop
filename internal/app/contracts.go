// Package app содержит только данные, доступные интерфейсу через Wails.
package app

type Profile struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type Conversation struct {
	ID        int       `json:"id"`
	ProfileID string    `json:"profileId"`
	Messages  []Message `json:"messages"`
}

type Attachment struct {
	Text     string `json:"text,omitempty"`
	ID       string `json:"id"`
	Name     string `json:"name"`
	MIMEType string `json:"mimeType"`
	Size     int64  `json:"size"`
}

type Question struct {
	Title        string   `json:"title"`
	Options      []string `json:"options,omitempty"`
	Descriptions []string `json:"descriptions,omitempty"`
}

type GeneratedImage struct {
	Owner  string `json:"owner,omitempty"`
	Kind   string `json:"kind,omitempty"`
	ID     string `json:"id"`
	Status string `json:"status"`
	URL    string `json:"url,omitempty"`
}

type Message struct {
	Generated   []GeneratedImage `json:"generated,omitempty"`
	Actions     []string         `json:"actions,omitempty"`
	Questions   []Question       `json:"questions,omitempty"`
	Images      []string         `json:"images,omitempty"`
	ID          string           `json:"id"`
	Role        string           `json:"role"`
	Text        string           `json:"text"`
	Attachments []Attachment     `json:"attachments"`
}

type Task struct {
	ID       string     `json:"id"`
	ThreadID int        `json:"threadId"`
	Status   string     `json:"status"`
	Error    *ChatError `json:"error,omitempty"`
}

type Permission struct {
	ID          string `json:"id"`
	TaskID      string `json:"taskId"`
	Description string `json:"description"`
	Decision    string `json:"decision"`
}

type ChatError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type Request struct {
	Attachments   []Attachment `json:"attachments,omitempty"`
	Media         string       `json:"media,omitempty"`
	MediaSize     string       `json:"mediaSize,omitempty"`
	Seconds       string       `json:"seconds,omitempty"`
	Resume        string       `json:"resume,omitempty"`
	ReplyLanguage string       `json:"replyLanguage,omitempty"`
	GenerateImage bool         `json:"generateImage,omitempty"`
	FullAccess    bool         `json:"fullAccess,omitempty"`
	Skill         string       `json:"skill,omitempty"`
	Project       bool         `json:"project,omitempty"`
	Model         string       `json:"model,omitempty"`
	Effort        string       `json:"effort,omitempty"`
	Images        []string     `json:"images,omitempty"`
	ThreadID      int          `json:"threadId"`
	TaskID        string       `json:"taskId"`
	Text          string       `json:"text"`
}

type RateWindow struct {
	UsedPercent *float64 `json:"usedPercent"`
	ResetsAt    int64    `json:"resetsAt,omitempty"`
	Minutes     int64    `json:"windowDurationMins,omitempty"`
}
type Limits struct {
	LimitID   string      `json:"limitId,omitempty"`
	Primary   *RateWindow `json:"primary,omitempty"`
	Secondary *RateWindow `json:"secondary,omitempty"`
}

type Event struct {
	Limits         *Limits    `json:"limits,omitempty"`
	ProfileID      string     `json:"profileId,omitempty"`
	ConversationID string     `json:"conversationId,omitempty"`
	TurnID         string     `json:"turnId,omitempty"`
	ThreadID       int        `json:"threadId"`
	TaskID         string     `json:"taskId"`
	Seq            int        `json:"seq"`
	Kind           string     `json:"kind"`
	Text           string     `json:"text,omitempty"`
	Error          *ChatError `json:"error,omitempty"`
}
