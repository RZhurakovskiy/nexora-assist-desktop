package profiles

import "github.com/RZhurakovskiy/nexora-assistant-desktop/internal/locales"

// SetLanguage synchronizes native dialogs with the webview's language.
func (s *Startup) SetLanguage(code string) { locales.Set(code) }
