package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type config struct {
	Archive, ArchiveSHA256, SparkleSignature, Sparkle string
	AppBundle, ProfileDir, Version                    string
	HandoffFile, PendingFile                          string
	AppArgs                                           []string
	ArchiveSize                                       int64
	AppProcessID                                      int
}

func verifyArchive(cfg config) error {
	archive, err := os.Open(cfg.Archive)
	if err != nil {
		return err
	}
	defer archive.Close()
	hash := sha256.New()
	size, err := io.Copy(hash, archive)
	if err != nil {
		return err
	}
	if size != cfg.ArchiveSize || hex.EncodeToString(hash.Sum(nil)) != cfg.ArchiveSHA256 {
		return errors.New("staged Sparkle archive failed integrity verification")
	}
	return nil
}

func startTheia(cfg config, readyDir string) (*exec.Cmd, error) {
	args := []string{"-n", "-a", cfg.AppBundle}
	if readyDir != "" {
		log := filepath.Join(readyDir, "application.log")
		args = append(args, "-W", "--stdout", log, "--stderr", log)
	}
	args = append(args, "--args")
	args = append(args, cfg.AppArgs...)
	args = append(args, "--user-data-dir="+cfg.ProfileDir)
	if readyDir != "" {
		args = append(args, "--theia-update-ready-dir="+readyDir)
	}
	app := exec.Command("/usr/bin/open", args...)
	app.Stdout = os.Stdout
	app.Stderr = os.Stderr
	return app, app.Start()
}

func stopTheia(readyDir string) {
	started, err := os.ReadFile(filepath.Join(readyDir, "started"))
	if err != nil {
		return
	}
	pid, err := strconv.Atoi(string(started))
	if err == nil && pid > 1 {
		_ = syscall.Kill(pid, syscall.SIGTERM)
	}
}

func confirmLaunch(cfg config, readyDir string) error {
	version, err := exec.Command("/usr/libexec/PlistBuddy", "-c", "Print :CFBundleVersion",
		filepath.Join(cfg.AppBundle, "Contents", "Info.plist")).Output()
	if err != nil {
		return fmt.Errorf("could not read the installed bundle version: %w", err)
	}
	if strings.TrimSpace(string(version)) != cfg.Version {
		return fmt.Errorf("Sparkle left version %s installed (expected %s)", strings.TrimSpace(string(version)), cfg.Version)
	}
	app, err := startTheia(cfg, readyDir)
	if err != nil {
		return err
	}
	fmt.Fprintf(os.Stderr, "Waiting for Launch Services to open Theia %s\n", cfg.Version)
	exit := make(chan error, 1)
	go func() { exit <- app.Wait() }()
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	timer := time.NewTimer(45 * time.Second)
	defer timer.Stop()
	reportLaunchFailure := func() {
		started, _ := os.ReadFile(filepath.Join(readyDir, "started"))
		fmt.Fprintf(os.Stderr, "Updated Theia startup PID marker: %q\n", string(started))
		if output, err := os.ReadFile(filepath.Join(readyDir, "application.log")); err == nil {
			fmt.Fprintf(os.Stderr, "Updated Theia application log:\n%s\n", output)
		}
	}
	for {
		select {
		case err := <-exit:
			reportLaunchFailure()
			return fmt.Errorf("updated Theia exited before readiness: %v", err)
		case <-timer.C:
			stopTheia(readyDir)
			_ = app.Process.Kill()
			<-exit
			reportLaunchFailure()
			return errors.New("updated Theia did not open within 45 seconds")
		case <-ticker.C:
			marker, err := os.ReadFile(filepath.Join(readyDir, "ready"))
			if err != nil {
				continue
			}
			if string(marker) == cfg.Version {
				select {
				case err := <-exit:
					return fmt.Errorf("updated Theia exited during readiness: %v", err)
				case <-time.After(250 * time.Millisecond):
					_ = app.Process.Kill()
					<-exit
					return nil
				}
			}
			stopTheia(readyDir)
			_ = app.Process.Kill()
			<-exit
			reportLaunchFailure()
			return errors.New("updated Theia reported the wrong version")
		}
	}
}

func applySparkleUpdate(cfg config) error {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	defer listener.Close()
	base := "http://" + listener.Addr().String()
	mux := http.NewServeMux()
	mux.HandleFunc("/appcast.xml", func(w http.ResponseWriter, _ *http.Request) {
		version := strings.Builder{}
		_ = xml.EscapeText(&version, []byte(cfg.Version))
		signature := strings.Builder{}
		_ = xml.EscapeText(&signature, []byte(cfg.SparkleSignature))
		w.Header().Set("Content-Type", "application/rss+xml")
		fmt.Fprintf(w, `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
<channel><title>Theia</title><item><title>Theia %s</title>
<sparkle:version>%s</sparkle:version><sparkle:shortVersionString>%s</sparkle:shortVersionString>
<enclosure url="%s/update.zip" length="%d" type="application/octet-stream" sparkle:edSignature="%s"/>
</item></channel></rss>`, version.String(), version.String(), version.String(), base, cfg.ArchiveSize, signature.String())
	})
	mux.HandleFunc("/update.zip", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFile(w, r, cfg.Archive)
	})
	server := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = server.Serve(listener) }()
	defer server.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	sparkle := exec.CommandContext(ctx, cfg.Sparkle, cfg.AppBundle, "--check-immediately",
		"--feed-url", base+"/appcast.xml", "--user-agent-name", "Theia", "--verbose")
	sparkle.Stdout = os.Stdout
	sparkle.Stderr = os.Stderr
	return sparkle.Run()
}

func install(cfg config) error {
	if err := verifyArchive(cfg); err != nil {
		return err
	}
	backupDir, err := os.MkdirTemp(filepath.Dir(cfg.AppBundle), ".theia-update-backup-")
	if err != nil {
		return err
	}
	defer func() { _ = os.Remove(backupDir) }()
	backup := filepath.Join(backupDir, filepath.Base(cfg.AppBundle))
	ditto := exec.Command("/usr/bin/ditto", cfg.AppBundle, backup)
	if output, err := ditto.CombinedOutput(); err != nil {
		_ = os.RemoveAll(backup)
		return fmt.Errorf("could not back up Theia: %w: %s", err, output)
	}
	if err := os.WriteFile(cfg.HandoffFile, nil, 0600); err != nil {
		_ = os.RemoveAll(backup)
		return err
	}
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) {
		if err := syscall.Kill(cfg.AppProcessID, 0); errors.Is(err, syscall.ESRCH) {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if err := syscall.Kill(cfg.AppProcessID, 0); !errors.Is(err, syscall.ESRCH) {
		_ = os.RemoveAll(backup)
		return errors.New("Theia did not exit before installation")
	}

	readyDir, err := os.MkdirTemp(filepath.Dir(cfg.PendingFile), "sparkle-ready-")
	if err == nil {
		defer os.RemoveAll(readyDir)
		err = applySparkleUpdate(cfg)
		if err == nil {
			err = confirmLaunch(cfg, readyDir)
		}
	}
	if err == nil {
		_ = os.RemoveAll(backup)
		_ = os.Remove(cfg.PendingFile)
		return nil
	}

	if removeErr := os.RemoveAll(cfg.AppBundle); removeErr != nil {
		return fmt.Errorf("%w; could not remove replacement: %v; backup: %s", err, removeErr, backup)
	}
	if restoreErr := os.Rename(backup, cfg.AppBundle); restoreErr != nil {
		return fmt.Errorf("%w; could not restore Theia: %v; backup: %s", err, restoreErr, backup)
	}
	if _, restoreErr := startTheia(cfg, ""); restoreErr != nil {
		return fmt.Errorf("%w; restored Theia did not reopen: %v", err, restoreErr)
	}
	return err
}

func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "Expected the update handoff file path.")
		os.Exit(1)
	}
	data, err := os.ReadFile(os.Args[1])
	if err == nil {
		var cfg config
		err = json.Unmarshal(data, &cfg)
		if err == nil {
			err = install(cfg)
		}
	}
	directory := filepath.Dir(os.Args[1])
	if strings.HasPrefix(filepath.Base(directory), "sparkle-handoff-") {
		_ = os.RemoveAll(directory)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
