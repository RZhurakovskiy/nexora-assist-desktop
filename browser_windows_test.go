//go:build paneltest

package main

import (
	"runtime"
	"testing"

	"golang.org/x/sys/windows"
)

func preparePanel(t *testing.T) {
	runtime.LockOSThread()
	t.Cleanup(runtime.UnlockOSThread)
	if err := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(windows.CoUninitialize)
}
