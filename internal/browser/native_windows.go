package browser

import (
	"encoding/hex"
	"errors"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"time"
	"unsafe"

	"github.com/wailsapp/go-webview2/pkg/combridge"
	loader "github.com/wailsapp/go-webview2/webviewloader"
	"golang.org/x/sys/windows"
)

var user32 = windows.NewLazySystemDLL("user32.dll")
var peek = user32.NewProc("PeekMessageW")
var translate = user32.NewProc("TranslateMessage")
var dispatch = user32.NewProc("DispatchMessageW")
var position = user32.NewProc("SetWindowPos")
var show = user32.NewProc("ShowWindow")
var destroy = user32.NewProc("DestroyWindow")
var visible = user32.NewProc("IsWindowVisible")

type platform struct{ requests chan operation }
type operation struct {
	request Request
	done    chan Status
}
type view struct {
	hwnd       uintptr
	controller *object
	page       *object

	state Status

	failed bool
}

func (p *platform) apply(r Request) (Status, error) {
	if p.requests == nil {
		if r.Action != "open" {
			return Status{}, nil
		}
		p.requests = make(chan operation)
		go run(p.requests)
	}
	op := operation{r, make(chan Status, 1)}
	select {
	case p.requests <- op:
	case <-time.After(5 * time.Second):
		return Status{}, errors.New("Браузер занят")
	}
	out := <-op.done
	if r.Action == "close" {
		p.requests = nil
	}
	return out, nil
}

// Все вызовы COM и оконные сообщения дочернего окна обрабатывает один STA.
func run(requests <-chan operation) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	v := &view{}
	if windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED) != nil {
		v.fail()
	} else {
		defer windows.CoUninitialize()
	}
	tick := time.NewTicker(12 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case op := <-requests:
			r := op.request
			if r.Action == "close" {
				v.close()
				op.done <- Status{}
				return
			}
			if r.Action == "open" && v.hwnd == 0 && !v.failed {
				v.init(r.Profile)
			}
			if !v.failed {
				v.command(r)
			}
			op.done <- v.state
		case <-tick.C:
			pump()
		}
	}
}
func pump() {
	var msg [64]byte
	ptr := uintptr(unsafe.Pointer(&msg))
	for i := 0; i < 100; i++ {
		ok, _, _ := peek.Call(ptr, 0, 0, 0, 1)
		if ok == 0 {
			return
		}
		translate.Call(ptr)
		dispatch.Call(ptr)
	}
}
func (v *view) fail() {
	v.failed = true
	v.state = Status{Error: "Не удалось запустить WebView2. Закройте браузер и повторите попытку."}
}

var findHost = windows.NewCallback(func(h windows.Handle, parent *windows.Handle) uintptr {
	var pid uint32
	windows.GetWindowThreadProcessId(windows.HWND(h), &pid)
	if pid == uint32(os.Getpid()) {
		var name [100]uint16
		user32.NewProc("GetWindowTextW").Call(uintptr(h), uintptr(unsafe.Pointer(&name[0])), 100)
		if windows.UTF16ToString(name[:]) == "Nexora Assistant Desktop" {
			*parent = h
			return 0
		}
	}
	return 1
})

func (v *view) init(profile string) {
	var parent windows.Handle
	var pin runtime.Pinner
	pin.Pin(&parent)
	defer pin.Unpin()
	windows.EnumWindows(findHost, unsafe.Pointer(&parent))
	root, err := os.UserCacheDir()
	if parent == 0 || err != nil {
		v.fail()
		return
	}
	class, _ := windows.UTF16PtrFromString("STATIC")
	v.hwnd, _, _ = user32.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(class)), 0, 0x46000000, 0, 0, 1, 1, uintptr(parent), 0, 0, 0)
	if v.hwnd == 0 {
		v.fail()
		return
	}
	// Различаем идентификаторы даже на файловой системе без учёта регистра.
	path := filepath.Join(root, "Nexora Assist Desktop", "Browser", hex.EncodeToString([]byte(profile)))
	if err := loader.CreateCoreWebView2EnvironmentWithOptions(v, loader.WithUserDataFolder(path)); err != nil {
		v.fail()
		return
	}
	deadline := time.Now().Add(12 * time.Second)
	for v.page == nil && !v.failed && time.Now().Before(deadline) {
		pump()
		time.Sleep(time.Millisecond)
	}
	if v.page == nil {
		v.fail()
	}
}

func (v *view) EnvironmentCompleted(code loader.HRESULT, env *loader.ICoreWebView2Environment) loader.HRESULT {
	if code < 0 || env == nil || v.failed {
		v.fail()
		return 0
	}
	e := (*object)(unsafe.Pointer(env))
	handler := combridge.New[created](v)
	defer handler.Close()
	if !e.call(3, v.hwnd, handler.Ref()) {
		v.fail()
	}
	return 0
}
func (v *view) close() {
	if v.controller != nil {
		v.controller.call(24)
		if v.page != nil {
			v.page.call(2)
		}
		v.controller.call(2)
	}
	if v.hwnd != 0 {
		destroy.Call(v.hwnd)
	}
}
func (v *view) command(r Request) {
	b := r.Bounds
	if r.Action == "layout" || r.Action == "open" {
		if b.Width == 0 || b.Height == 0 {
			show.Call(v.hwnd, 0)
		} else {
			px := func(x float64) uintptr { return uintptr(math.Round(x * b.Scale)) }
			width, height := px(b.Width), px(b.Height)
			position.Call(v.hwnd, 0, px(b.X), px(b.Y), width, height, 0x50)
			bounds := windows.Rect{Right: int32(width), Bottom: int32(height)}
			v.controller.call(6, uintptr(unsafe.Pointer(&bounds)))
			v.controller.call(23)
		}
	}
	ok := true
	switch r.Action {
	case "open":
		v.state = Status{URL: r.URL, Loading: true}
		uri, _ := windows.UTF16PtrFromString(r.URL)
		ok = v.page.call(5, uintptr(unsafe.Pointer(uri)))
	case "back":
		ok = v.page.call(40)
	case "forward":
		ok = v.page.call(41)
	case "reload":
		ok = v.page.call(31)
	}
	if !ok {
		v.state.Error = "Не удалось выполнить переход."
		v.state.Loading = false
	}
	v.state.Back = v.page.flag(38)
	v.state.Forward = v.page.flag(39)
	shown, _, _ := visible.Call(v.hwnd)
	v.state.Visible = shown != 0
}
