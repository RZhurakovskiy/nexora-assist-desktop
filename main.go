package main

import (
	"embed"
	"log"

	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/chat"
	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	err := wails.Run(&options.App{
		Title: "Nexora Assist", Width: 1120, Height: 760,
		MinWidth: 840, MinHeight: 540,
		BackgroundColour: options.NewRGB(22, 22, 25),
		AssetServer:      &assetserver.Options{Assets: assets},
		Bind:             []interface{}{&chat.Service{}},
	})
	if err != nil {
		log.Fatal(err)
	}
}
