package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/engine"
)

func main() {
	if err := install(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func install() error {
	candidate := flag.String("candidate", "", "стабильная версия для проверки в CI")
	latest := flag.Bool("latest", false, "показать стабильную версию npm")
	dest := flag.String("dest", filepath.Join("build", "bin", "engine"), "новый каталог для движка")
	sumFile := flag.String("sum-file", "", "сохранить SHA-512 проверенного пакета")
	flag.Parse()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	client := engine.Client()
	if *latest {
		v, err := engine.Latest(ctx, client)
		if err != nil {
			return err
		}
		fmt.Println(v)
		return nil
	}
	v, sum := engine.Bundled, engine.BundledSum()
	if *candidate != "" {
		v = *candidate
		var err error
		sum, err = engine.CandidateSum(ctx, client, v)
		if err != nil {
			return err
		}
	}
	if err := engine.Install(ctx, client, *dest, v, sum); err != nil {
		return err
	}
	binary := filepath.Join(*dest, "bin", "codex")
	if runtime.GOOS == "windows" {
		binary += ".exe"
	}
	check := exec.CommandContext(ctx, binary, "--version")
	check.Stdout = os.Stdout
	if err := check.Run(); err != nil {
		return err
	}
	if *sumFile != "" {
		return os.WriteFile(*sumFile, []byte(sum), 0600)
	}
	return nil
}
