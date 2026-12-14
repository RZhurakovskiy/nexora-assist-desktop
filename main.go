package main

import (
	"context"
	"embed"
	"log"

	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/chat"
	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	var runtimeCtx context.Context
	ready := make(chan struct{})
	service, closeService := chat.New(func(event app.Event) {
		<-ready
		runtime.EventsEmit(runtimeCtx, "chat:stream", event)
	})
	err := wails.Run(&options.App{
		OnStartup: func(ctx context.Context) {
			runtimeCtx = ctx
			close(ready)
		},
		OnShutdown: func(context.Context) { closeService() },
		Title:      "Nexora Assist", Width: 1120, Height: 760,
		MinWidth: 840, MinHeight: 540,
		BackgroundColour: options.NewRGB(22, 22, 25),
		AssetServer:      &assetserver.Options{Assets: assets},
		Bind:             []interface{}{service},
	})
	if err != nil {
		log.Fatal(err)
	}
}
