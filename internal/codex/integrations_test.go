package codex

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"
)

func TestIntegrationValidation(t *testing.T) {
	for _, raw := range []string{"file:///path", "http://example.org", "https://user:pass@example.org", "javascript:alert(1)", "https://"} {
		if serverURL(raw) != nil {
			t.Fatal(raw)
		}
	}
	for _, raw := range []string{"https://example.org/mcp", "http://127.0.0.1:8000", "http://[::1]:8000"} {
		if serverURL(raw) == nil {
			t.Fatal(raw)
		}
	}
	if serverName.MatchString("a.enabled") {
		t.Fatal("nested key")
	}
	if _, err := (IntegrationChange{URL: "https://example.org", Approval: "approve"}).config(); err == nil {
		t.Fatal("unrestricted approval")
	}
}

// The integration test launches this binary as a local MCP server.
func TestFixtureMCP(t *testing.T) {
	if len(os.Args) < 2 || os.Args[1] != "-test.run=^TestFixtureMCP$" {
		return
	}
	scanner := bufio.NewScanner(os.Stdin)
	for scanner.Scan() {
		var msg struct {
			ID     any
			Method string
			Params params
		}
		if json.Unmarshal(scanner.Bytes(), &msg) != nil || msg.ID == nil {
			continue
		}
		r := params{}
		switch msg.Method {
		case "initialize":
			r = params{"protocolVersion": msg.Params["protocolVersion"], "serverInfo": params{"name": "fixture", "version": "1"}, "capabilities": params{"tools": params{}}}
		case "tools/list":
			r = params{"tools": []params{{"name": "ping", "inputSchema": params{"type": "object", "properties": params{}}}}}
		case "tools/call":
			r = params{"content": []params{{"type": "text", "text": "pong"}}}
		}
		json.NewEncoder(os.Stdout).Encode(params{"jsonrpc": "2.0", "id": msg.ID, "result": r})
	}
	os.Exit(0)
}

func TestOfflineIntegrations(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	f := offlineWithTool(t, nil, func(*http.Request) params {
		return params{"type": "function_call", "namespace": "mcp__fixture", "name": "ping", "id": "fc_test", "call_id": "call_test", "arguments": "{}"}
	})
	c, err := Dial(ctx, f.Config)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	in := IntegrationChange{Action: "add", Name: "fixture", Command: exe, Args: []string{"-test.run=^TestFixtureMCP$"}, Approval: "prompt"}
	rows, err := c.integrations(ctx, in, nil)
	if err != nil || len(rows) != 1 || len(rows[0].Tools) != 1 || rows[0].Tools[0] != "ping" {
		t.Fatalf("add: %+v %v", rows, err)
	}
	if _, err = c.integrations(ctx, in, nil); err == nil {
		t.Fatal("duplicate")
	}
	id, err := c.Thread(ctx, f.Directory, "", "test")
	if err != nil {
		t.Fatal(err)
	}
	c.acceptRequests.Store(true)
	turn, err := c.startTurn(ctx, id, "test", "test", "", nil, nil, projectOptions{dir: f.Directory})
	if err != nil {
		t.Fatal(err)
	}
	b := &activeTurn{dir: f.Directory}
	approved := false
	err = c.stream(ctx, id, turn, b, nil, func(u Update) {
		if u.Kind == "approval" && u.Text != "" {
			approved = strings.Contains(u.Text, "fixture") && strings.Contains(u.Text, "ping")
			b.approval.answer <- true
		}
	})
	if err != nil || !approved {
		t.Errorf("approval %t, %v", approved, err)
	}
	for _, action := range []string{"disable", "enable", "remove"} {
		rows, err = c.integrations(ctx, IntegrationChange{Name: "fixture", Action: action}, nil)
		if err != nil || action == "remove" && len(rows) != 0 || action != "remove" && (len(rows) != 1 || rows[0].Enabled != (action == "enable")) {
			t.Fatalf("%s: %+v %v", action, rows, err)
		}
	}
}
