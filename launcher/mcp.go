package main

// `dovre mcp [--token-file <path>]`: Dovre's stdio MCP bridge (dovre#595), wrapping src/mcp-stdio.ts
// on the pinned Node so external local agents (Claude Code, Codex, Antigravity, omp) can reach
// POST /mcp with one entry. All diagnostics go to stderr; stdout is reserved for JSON-RPC.

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"syscall"
)

// McpScript: src/mcp-stdio.ts under the first root that has one ("" when none does).
func McpScript(roots ...string) string {
	for _, r := range roots {
		if r == "" {
			continue
		}
		if s := filepath.Join(r, "src", "mcp-stdio.ts"); exists(s) {
			return s
		}
	}
	return ""
}

func runMcp(p Paths, args []string) error {
	for _, a := range args {
		if a == "-h" || a == "--help" {
			fmt.Fprintln(os.Stderr, "usage: dovre mcp [--token-file <path>]")
			return nil
		}
	}
	var real string
	if exe, err := os.Executable(); err == nil {
		if r, err := filepath.EvalSymlinks(exe); err == nil {
			real = filepath.Dir(filepath.Dir(r))
		}
	}
	script := McpScript(p.Root, real)
	if script == "" {
		return errors.New("no Dovre core here (src/mcp-stdio.ts): `dovre mcp` needs a checkout of dovre")
	}
	h, err := bridgeHome()
	if err != nil {
		return err
	}
	node, err := ensureNode(h.Runtime(), os.Stderr)
	if err != nil {
		return err
	}
	cmdArgs := append([]string{"--experimental-strip-types", "--no-warnings", script}, args...)
	cmd := exec.Command(node, cmdArgs...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	if os.Getenv("DOVRE_PORT") == "" {
		cmd.Env = append(os.Environ(), fmt.Sprintf("DOVRE_PORT=%d", p.Port))
	}
	sigs := make(chan os.Signal, 1)
	signal.Notify(sigs, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(sigs)
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() {
		for s := range sigs {
			_ = cmd.Process.Signal(s)
		}
	}()
	if err := cmd.Wait(); err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			os.Exit(max(ee.ExitCode(), 1))
		}
		return err
	}
	return nil
}
