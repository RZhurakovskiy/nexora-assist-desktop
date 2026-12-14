package browser

import (
	"github.com/wailsapp/go-webview2/pkg/combridge"
	"golang.org/x/sys/windows"
	"syscall"
	"unsafe"
)

// WebView2.h 1.0.2903.40, win64. Номера методов включают IUnknown и базовые интерфейсы.
type object struct{ table *[80]uintptr }

//go:uintptrescapes
func (o *object) call(slot int, args ...uintptr) bool {
	hr, _, _ := syscall.SyscallN(o.table[slot], append([]uintptr{uintptr(unsafe.Pointer(o))}, args...)...)
	return int32(hr) >= 0
}
func (o *object) get(slot int) *object {
	var result *object
	o.call(slot, uintptr(unsafe.Pointer(&result)))
	return result
}
func (o *object) flag(slot int) bool {
	var n int32
	return o.call(slot, uintptr(unsafe.Pointer(&n))) && n != 0
}
func (o *object) text(slot int) string {
	var p *uint16
	if !o.call(slot, uintptr(unsafe.Pointer(&p))) || p == nil {
		return ""
	}
	defer windows.CoTaskMemFree(unsafe.Pointer(p))
	return windows.UTF16PtrToString(p)
}

type created interface{ created(uintptr, *object) }
type starting interface{ starting(*object) }
type completed interface{ completed(*object) }
type popup interface{ popup(*object) }
type permission interface{ permission(*object) }
type download interface{ download(*object) }

func init() {
	combridge.RegisterVTable[combridge.IUnknown, created]("{6c4819f3-c9b7-4260-8127-c9f5bde7f68c}", func(this, hr uintptr, c *object) uintptr { combridge.Resolve[created](this).created(hr, c); return 0 })
	combridge.RegisterVTable[combridge.IUnknown, starting]("{9adbe429-f36d-432b-9ddc-f8881fbd76e3}", func(this, _ uintptr, a *object) uintptr { combridge.Resolve[starting](this).starting(a); return 0 })
	combridge.RegisterVTable[combridge.IUnknown, completed]("{d33a35bf-1c49-4f98-93ab-006e0533fe1c}", func(this, _ uintptr, a *object) uintptr { combridge.Resolve[completed](this).completed(a); return 0 })
	combridge.RegisterVTable[combridge.IUnknown, popup]("{d4c185fe-c81c-4989-97af-2d3fa7ab5651}", func(this, _ uintptr, a *object) uintptr { combridge.Resolve[popup](this).popup(a); return 0 })
	combridge.RegisterVTable[combridge.IUnknown, permission]("{15e1c6a3-c72a-4df3-91d7-d097fbec6bfd}", func(this, _ uintptr, a *object) uintptr { combridge.Resolve[permission](this).permission(a); return 0 })
	combridge.RegisterVTable[combridge.IUnknown, download]("{efedc989-c396-41ca-83f7-07f845a55724}", func(this, _ uintptr, a *object) uintptr { combridge.Resolve[download](this).download(a); return 0 })
}
func listen[T any](o *object, slot int, listener T) bool {
	h := combridge.New[T](listener)
	defer h.Close()
	var token int64
	return o.call(slot, h.Ref(), uintptr(unsafe.Pointer(&token)))
}
func (v *view) created(hr uintptr, c *object) {
	if int32(hr) < 0 || c == nil || v.failed {
		v.fail()
		return
	}
	c.call(1)
	v.controller = c
	v.page = c.get(25)
	if v.page == nil || !v.configure() {
		v.fail()
	}
}
func (v *view) configure() bool {
	p := v.page
	s := p.get(3)
	if s == nil {
		return false
	}
	defer s.call(2)
	// Отключаем сообщения, диалоги, DevTools, меню и объекты хоста.
	for _, slot := range []int{6, 8, 12, 14, 16} {
		if !s.call(slot, 0) {
			return false
		}
	}
	id, _ := windows.GUIDFromString("{20d02d59-6df2-42dc-bd06-f98a694b1302}")
	var ext *object
	if !p.call(0, uintptr(unsafe.Pointer(&id)), uintptr(unsafe.Pointer(&ext))) || ext == nil {
		return false
	}
	defer ext.call(2)
	return listen[starting](p, 7, v) && listen[starting](p, 17, v) && listen[completed](p, 15, v) && listen[popup](p, 44, v) && listen[permission](p, 23, v) && listen[download](ext, 75, v)
}
func (v *view) starting(a *object) {
	if !allowed(a.text(3)) {
		a.call(8, 1)
	}
}
func (v *view) completed(a *object) {
	v.state.Loading = false
	if !a.flag(3) {
		v.state.Error = "Не удалось загрузить страницу."
		return
	}
	v.state.Error = ""
	if target := v.page.text(4); allowed(target) {
		v.state.URL = target
	}
}
func (v *view) popup(a *object)      { a.call(6, 1) }
func (v *view) permission(a *object) { a.call(7, 2) }
func (v *view) download(a *object)   { v.state.DownloadBlocked = a.call(5, 1) && a.call(9, 1) }
