package codex

import (
	"os"
	"runtime"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

var openWith = windows.NewLazySystemDLL("shell32.dll").NewProc("SHOpenWithDialog")

func chooseEditor(file *os.File) error {
	path, err := windows.UTF16PtrFromString(file.Name())
	if err != nil || openWith.Find() != nil {
		return errEditor
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err = windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED); err != nil && err != syscall.Errno(1) {
		return errEditor
	}
	defer windows.CoUninitialize()
	// OAIF_EXEC открывает файл в программе, которую выбрал пользователь.
	info := struct {
		file, class *uint16
		flags       uint32
	}{file: path, flags: 4}
	hr, _, _ := openWith.Call(0, uintptr(unsafe.Pointer(&info)))
	runtime.KeepAlive(info)
	if int32(hr) < 0 && uint32(hr) != 0x800704c7 {
		return errEditor
	}
	return nil
}
