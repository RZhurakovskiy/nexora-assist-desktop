// Package updates управляет проверкой и сменой версии Codex без доступа к переписке.
package updates

import (
	"context"
	"fmt"
	"net/http"
	"regexp"
	"runtime"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/engine"
)

const AppVersion = "0.1.0"
const repository = "RZhurakovskiy/nexora-assistant-desktop"
const releasesURL = "https://api.github.com/repos/" + repository + "/releases?per_page=100"
const releasePage = "https://github.com/" + repository + "/releases/tag/"
const changelog = "https://github.com/openai/codex/releases/tag/rust-v"

var tag = regexp.MustCompile(`^(codex-)?v([0-9.]+)$`)
var validSum = regexp.MustCompile(`^[a-f0-9]{128}$`)

// В этой серии совместимости принимаются только результаты обеих платформ.
var approved = regexp.MustCompile(`(?m)^nexora-engine-v1 windows-amd64=([a-f0-9]{128}) linux-amd64=([a-f0-9]{128})\r?$`)

type release struct {
	Tag                          string `json:"tag_name"`
	Assets                       []asset
	Body                         string
	Immutable, Draft, Prerelease bool
}
type catalog struct {
	app, engine, sum, upstream string
	file                       asset
}

func parse(list []release, os string) catalog {
	var out catalog
	for _, r := range list {
		parts := tag.FindStringSubmatch(r.Tag)
		if r.Draft || r.Prerelease || parts == nil || !engine.Valid(parts[2]) {
			continue
		}
		v := parts[2]
		if parts[1] == "" {
			if engine.Newer(v, AppVersion) && (out.app == "" || engine.Newer(v, out.app)) {
				out.app = v
				out.file = asset{}
				if r.Immutable {
					for _, a := range r.Assets {
						if a.valid(os) {
							out.file = a
							break
						}
					}
				}
			}
			continue
		}
		hashes := approved.FindStringSubmatch(r.Body)
		if !r.Immutable || hashes == nil || out.engine != "" && !engine.Newer(v, out.engine) {
			continue
		}
		out.engine, out.sum = v, hashes[1]
		if os == "linux" {
			out.sum = hashes[2]
		}
	}
	return out
}
func lookup(ctx context.Context, c *http.Client) (catalog, error) {
	var releases []release
	if err := engine.ReadJSON(ctx, c, releasesURL, &releases); err != nil {
		return catalog{}, fmt.Errorf("не удалось проверить выпуски Nexora: %w", err)
	}
	out := parse(releases, runtime.GOOS)
	// Сведения npm только для индикации, разрешение на установку даёт выпуск Nexora.
	v, err := engine.Latest(ctx, c)
	if err != nil {
		return out, fmt.Errorf("не удалось проверить новые версии OpenAI: %w", err)
	}
	out.upstream = v
	return out, nil
}
