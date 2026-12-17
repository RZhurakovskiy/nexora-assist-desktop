package codex

import (
	"context"
	"os"
	"time"

	"github.com/godbus/dbus/v5"
)

func chooseEditor(file *os.File) error {
	bus, err := dbus.SessionBus()
	if err != nil || !bus.SupportsUnixFDs() {
		return errEditor
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	portal := bus.Object("org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop")
	options := map[string]dbus.Variant{"ask": dbus.MakeVariant(true)}
	if call := portal.CallWithContext(ctx, "org.freedesktop.portal.OpenURI.OpenFile", 0, "", dbus.UnixFD(file.Fd()), options); call.Err != nil {
		return errEditor
	}
	return nil
}
