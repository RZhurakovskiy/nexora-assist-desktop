//go:build linux && cgo

package browser

/*
#cgo pkg-config: gtk+-3.0 webkit2gtk-4.1
#include <gtk/gtk.h>
#include <stdlib.h>
#include <webkit2/webkit2.h>

typedef struct {
  const char *action, *url;
  int x, y, width, height, back, forward, loading, failed, visible, blocked;
  char *source;
  GAsyncQueue *done;
} Request;

static GtkWidget *overlay;
static WebKitWebView *page;
static gboolean failed, blocked;

static gboolean policy(WebKitWebView *view, WebKitPolicyDecision *decision,
                       WebKitPolicyDecisionType type, gpointer data) {
  if (type == WEBKIT_POLICY_DECISION_TYPE_RESPONSE) {
    if (webkit_response_policy_decision_is_mime_type_supported(
            WEBKIT_RESPONSE_POLICY_DECISION(decision)))
      return FALSE;
  } else if (type == WEBKIT_POLICY_DECISION_TYPE_NAVIGATION_ACTION) {
    WebKitNavigationAction *action =
        webkit_navigation_policy_decision_get_navigation_action(
            WEBKIT_NAVIGATION_POLICY_DECISION(decision));
    const char *url = webkit_uri_request_get_uri(
        webkit_navigation_action_get_request(action));
    GUri *uri = g_uri_parse(url, G_URI_FLAGS_NONE, NULL);
    if (uri) {
      gboolean ok = g_uri_get_host(uri) && !g_uri_get_userinfo(uri) &&
                    (g_str_equal(g_uri_get_scheme(uri), "https") ||
                     g_str_equal(g_uri_get_scheme(uri), "http"));
      g_uri_unref(uri);
      if (ok)
        return FALSE;
    }
  }
  webkit_policy_decision_ignore(decision);
  return TRUE;
}
static gboolean deny(WebKitWebView *v, WebKitPermissionRequest *req,
                     gpointer data) {
  webkit_permission_request_deny(req);
  return TRUE;
}
static void cancelDownload(WebKitWebContext *ctx, WebKitDownload *download,
                           gpointer data) {
  webkit_download_cancel(download);
  if (page && ctx == webkit_web_view_get_context(page))
    blocked = TRUE;
}
static gboolean onError(WebKitWebView *v, WebKitLoadEvent event,
                        const char *url, GError *err, gpointer data) {
  if (v == page && !g_error_matches(err, WEBKIT_NETWORK_ERROR,
                                    WEBKIT_NETWORK_ERROR_CANCELLED))
    failed = TRUE;
  return FALSE;
}
static void changed(WebKitWebView *v, WebKitLoadEvent event, gpointer data) {
  if (v == page && event == WEBKIT_LOAD_STARTED)
    failed = FALSE;
}
static gboolean attach(void) {
  if (!overlay) {
    GList *windows = gtk_window_list_toplevels();
    GtkWidget *host = NULL;
    for (GList *p = windows; p; p = p->next) {
      if (!g_strcmp0(gtk_window_get_title(GTK_WINDOW(p->data)),
                     "Nexora Assistant Desktop")) {
        host = p->data;
        break;
      }
    }
    g_list_free(windows);
    if (!host)
      return FALSE;
    GtkWidget *root = gtk_bin_get_child(GTK_BIN(host));
    if (!root)
      return FALSE;
    g_object_ref(root);
    gtk_container_remove(GTK_CONTAINER(host), root);
    overlay = gtk_overlay_new();
    gtk_container_add(GTK_CONTAINER(host), overlay);
    gtk_container_add(GTK_CONTAINER(overlay), root);
    g_object_unref(root);
    gtk_widget_show(overlay);
    g_object_add_weak_pointer(G_OBJECT(overlay), (gpointer *)&overlay);
  }
  WebKitWebContext *context = webkit_web_context_new_ephemeral();
  g_signal_connect(context, "download-started", G_CALLBACK(cancelDownload),
                   NULL);
  page = WEBKIT_WEB_VIEW(webkit_web_view_new_with_context(context));
  g_object_add_weak_pointer(G_OBJECT(page), (gpointer *)&page);
  g_object_unref(context);
  g_signal_connect(page, "decide-policy", G_CALLBACK(policy), NULL);
  g_signal_connect(page, "permission-request", G_CALLBACK(deny), NULL);
  g_signal_connect(page, "context-menu", G_CALLBACK(gtk_true), NULL);
  g_signal_connect(page, "load-failed", G_CALLBACK(onError), NULL);
  g_signal_connect(page, "load-changed", G_CALLBACK(changed), NULL);
  gtk_overlay_add_overlay(GTK_OVERLAY(overlay), GTK_WIDGET(page));
  return TRUE;
}

static gboolean applyOnGTK(gpointer data) {
  Request *r = data;
  if (!strcmp(r->action, "close")) {
    if (page) {
      g_object_remove_weak_pointer(G_OBJECT(page), (gpointer *)&page);
      gtk_widget_destroy(GTK_WIDGET(page));
      page = NULL;
    }
    failed = blocked = FALSE;
    goto done;
  }
  gboolean open = !strcmp(r->action, "open");
  if (!page && (!open || !attach())) {
    r->failed = open;
    goto done;
  }
  GtkWidget *widget = GTK_WIDGET(page);
  if (open || !strcmp(r->action, "layout")) {
    if (!r->width || !r->height)
      gtk_widget_hide(widget);
    else {
      gtk_widget_set_margin_start(widget, r->x);
      gtk_widget_set_margin_top(widget, r->y);
      gtk_widget_set_margin_end(
          widget,
          MAX(0, gtk_widget_get_allocated_width(overlay) - r->width - r->x));
      gtk_widget_set_margin_bottom(
          widget,
          MAX(0, gtk_widget_get_allocated_height(overlay) - r->height - r->y));
      gtk_widget_show(widget);
    }
  }
  if (open)
    webkit_web_view_load_uri(page, r->url);
  else if (!strcmp(r->action, "back"))
    webkit_web_view_go_back(page);
  else if (!strcmp(r->action, "forward"))
    webkit_web_view_go_forward(page);
  else if (!strcmp(r->action, "reload"))
    webkit_web_view_reload(page);
  r->source = g_strdup(webkit_web_view_get_uri(page));
  r->blocked = blocked;
  r->visible = gtk_widget_get_mapped(widget);
  r->loading = webkit_web_view_is_loading(page);
  r->back = webkit_web_view_can_go_back(page);
  r->forward = webkit_web_view_can_go_forward(page);
  r->failed = failed;
done:
  g_async_queue_push(r->done, GINT_TO_POINTER(1));
  return G_SOURCE_REMOVE;
}
static void submit(Request *r) {
  r->done = g_async_queue_new();
  g_idle_add(applyOnGTK, r);
  g_async_queue_pop(r->done);
  g_async_queue_unref(r->done);
  r->done = NULL;
}
*/
import "C"
import (
	"math"
	"unsafe"
)

type platform struct{}

func (*platform) apply(r Request) (Status, error) {
	action := C.CString(r.Action)
	defer C.free(unsafe.Pointer(action))
	url := C.CString(r.URL)
	defer C.free(unsafe.Pointer(url))
	b := r.Bounds
	req := C.Request{action: action, url: url, x: C.int(math.Round(b.X)), y: C.int(math.Round(b.Y)), width: C.int(math.Round(b.Width)), height: C.int(math.Round(b.Height))}
	C.submit(&req)
	result := Status{Loading: req.loading != 0, Back: req.back != 0, Forward: req.forward != 0}
	result.DownloadBlocked = req.blocked != 0
	result.Visible = req.visible != 0
	if req.source != nil {
		result.URL = C.GoString(req.source)
		C.g_free(C.gpointer(req.source))
	}
	if req.failed != 0 {
		result.Error = "Не удалось загрузить страницу."
	}
	return result, nil
}
