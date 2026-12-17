package main

import (
	"io"
	"os"
)

func openPipe(channel string) (io.ReadWriteCloser, error) {
	return os.OpenFile(`\\.\pipe\dayflow-`+channel, os.O_RDWR, 0)
}
