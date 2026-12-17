// DayflowMCP is a stdio executable. It never opens a network socket on Windows.
// The UI creates a random per-session named pipe only after access is enabled.
package main

import (
	"bufio"
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"time"
)

//go:embed tools.json
var tools json.RawMessage

type object = map[string]any
type session struct {
	Channel string
	Secret  string
}
type result struct {
	Result json.RawMessage
	Error  string
}

var validID = regexp.MustCompile("^[0-9a-f]{64}$")

const inactive = "Open Dayflow and enable calendar access in ChatGPT settings."
const timeout = "Dayflow did not respond. Check your calendar before retrying a write."

func exchange(name string, args object) result {
	home := os.Getenv("LOCALAPPDATA")
	if home == "" && filepath.IsAbs(os.Getenv("USERPROFILE")) {
		home = filepath.Join(os.Getenv("USERPROFILE"), "AppData", "Local")
	}
	if home == "" || !filepath.IsAbs(home) {
		return result{Error: inactive}
	}
	raw, err := os.ReadFile(filepath.Join(home, "Dayflow", "bridge.json"))
	var s session
	if err != nil || len(raw) > 1024 || json.Unmarshal(raw, &s) != nil || !validID.MatchString(s.Channel) || !validID.MatchString(s.Secret) {
		return result{Error: inactive}
	}
	data, err := json.Marshal(object{"secret": s.Secret, "command": object{"name": name, "args": args}})
	if err != nil || len(data) > 32768 {
		return result{Error: "Request too large."}
	}
	stream, err := openPipe(s.Channel)
	if err != nil {
		return result{Error: inactive}
	}
	defer stream.Close()
	if _, err = stream.Write(append(data, '\n')); err != nil {
		return result{Error: timeout}
	}
	var reply result
	if json.NewDecoder(io.LimitReader(stream, 3<<20)).Decode(&reply) != nil ||
		(reply.Error == "" && (len(reply.Result) == 0 || reply.Result[0] != '{')) {
		return result{Error: timeout}
	}
	return reply
}

func timedCall(name string, args object) result {
	done := make(chan result, 1)
	go func() { done <- exchange(name, args) }()
	select {
	case out := <-done:
		return out
	case <-time.After(12 * time.Second):
		return result{Error: timeout}
	}
}

func respond(line []byte) object {
	var msg object
	decode := json.NewDecoder(bytes.NewReader(line))
	decode.UseNumber()
	var id any
	invalid := func(code int, detail string) object {
		return object{"jsonrpc": "2.0", "id": id, "error": object{"code": code, "message": detail}}
	}
	if !json.Valid(line) {
		return invalid(-32700, "Invalid JSON.")
	}
	if len(line) > 65536 || decode.Decode(&msg) != nil || msg["jsonrpc"] != "2.0" {
		return invalid(-32600, "Invalid request.")
	}
	method, ok := msg["method"].(string)
	if !ok {
		return invalid(-32600, "Method required.")
	}
	if _, present := msg["id"]; !present {
		return nil
	}
	switch msg["id"].(type) {
	case string, json.Number:
		id = msg["id"]
	default:
		return invalid(-32600, "Invalid ID.")
	}
	params, _ := msg["params"].(object)
	meta, _ := params["_meta"].(object)
	version, _ := meta["io.modelcontextprotocol/protocolVersion"].(string)
	info := object{"name": "dayflow", "version": "1.2.3", "title": "Dayflow"}
	capabilities := object{"tools": object{}}
	legacy := func(v string) bool { return v == "2025-11-25" || v == "2025-06-18" || v == "2025-03-26" }
	out := object{}
	if version == "2026-07-28" {
		out["resultType"] = "complete"
	} else if version != "" && !legacy(version) {
		return invalid(-32022, "Unsupported protocol version.")
	}
	switch method {
	case "initialize":
		v, _ := params["protocolVersion"].(string)
		if !legacy(v) {
			v = "2025-11-25"
		}
		out = object{"protocolVersion": v, "serverInfo": info, "capabilities": capabilities}
	case "server/discover":
		out = object{"resultType": "complete", "supportedVersions": []string{"2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"}, "capabilities": capabilities, "_meta": object{"io.modelcontextprotocol/serverInfo": info}}
	case "ping":
	case "tools/list":
		out["tools"] = tools
	case "tools/call":
		name, _ := params["name"].(string)
		args, _ := params["arguments"].(object)
		if params["arguments"] == nil {
			args = object{}
		}
		if args == nil {
			return invalid(-32602, "Invalid arguments.")
		}
		var definitions []struct {
			Name        string
			InputSchema struct{ Properties object }
		}
		if json.Unmarshal(tools, &definitions) != nil {
			return invalid(-32603, "Missing tool definitions.")
		}
		var fields object
		for _, tool := range definitions {
			if tool.Name == name {
				fields = tool.InputSchema.Properties
			}
		}
		if fields == nil {
			return invalid(-32602, "Unknown Dayflow tool.")
		}
		for key := range args {
			if _, ok := fields[key]; !ok {
				return invalid(-32602, "Unexpected tool argument.")
			}
		}
		data := timedCall(name, args)
		text := data.Error
		if text != "" {
			out["isError"] = true
		} else {
			out["structuredContent"] = data.Result
			text = string(data.Result)
		}
		out["content"] = []object{{"type": "text", "text": text}}
	default:
		return invalid(-32601, "Method not found.")
	}
	return object{"id": id, "jsonrpc": "2.0", "result": out}
}

func main() {
	if len(os.Args) > 1 && os.Args[1] != "--stdio" {
		fmt.Fprintln(os.Stderr, "Usage: DayflowMCP --stdio")
		os.Exit(2)
	}
	input := bufio.NewScanner(os.Stdin)
	input.Buffer(make([]byte, 4096), 1<<20)
	output := json.NewEncoder(os.Stdout)
	for input.Scan() {
		line := bytes.TrimSpace(input.Bytes())
		if len(line) > 0 {
			if reply := respond(line); reply != nil {
				if output.Encode(reply) != nil {
					return
				}
			}
		}
	}
}
