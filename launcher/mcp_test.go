package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestMcpScript(t *testing.T) {
	empty, core := t.TempDir(), t.TempDir()
	if err := os.MkdirAll(filepath.Join(core, "src"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(core, "src", "mcp-stdio.ts"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if got := McpScript(empty, "", core); got != filepath.Join(core, "src", "mcp-stdio.ts") {
		t.Errorf("McpScript = %q", got)
	}
	if got := McpScript(empty, ""); got != "" {
		t.Errorf("no core: McpScript = %q", got)
	}
}

func TestMcpInvocation(t *testing.T) {
	v, a := Invocation([]string{"mcp", "--token-file", "/tmp/tok"})
	if v != "mcp" || a != "--token-file" {
		t.Errorf("Invocation = %q %q", v, a)
	}
}
