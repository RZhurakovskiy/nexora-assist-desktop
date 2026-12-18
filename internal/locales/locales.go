// Package locales shares desktop strings with the React client.
package locales

import (
	_ "embed"
	"encoding/json"
	"sync/atomic"
)

//go:embed en.json
var dictionary []byte

var english map[string]string
var useEnglish atomic.Bool

func init() {
	if err := json.Unmarshal(dictionary, &english); err != nil {
		panic(err)
	}
}

func Set(code string) { useEnglish.Store(code == "en") }
func Code() string {
	if useEnglish.Load() {
		return "en"
	}
	return "ru"
}
func Text(key string) string {
	if useEnglish.Load() && english[key] != "" {
		return english[key]
	}
	return key
}
