//go:build !windows

package main

import (
	"io"
	"net"
	"os"
	"path/filepath"
	"time"
)

// Only used by the cross-platform integration test.
func openPipe(channel string) (io.ReadWriteCloser, error) {
	return net.DialTimeout("unix", filepath.Join(os.Getenv("LOCALAPPDATA"), "Dayflow", channel[:20]+".sock"), time.Second)
}
