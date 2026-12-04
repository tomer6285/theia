package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

type config struct {
	Installer, InstallerSHA256, AppPath, BundleSHA256 string
	ProfileDir, HandoffFile, PendingFile, Version     string
	AppProcessID                                      uint32
}

func verifyFile(path, want string) error {
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()

	return verify(file, path, want)
}

func verify(file io.Reader, path, want string) error {
	hash := sha256.New()
	if _, err := io.Copy(hash, file); err != nil {
		return err
	}
	if !strings.EqualFold(hex.EncodeToString(hash.Sum(nil)), want) {
		return fmt.Errorf("SHA-256 mismatch for %s", filepath.Base(path))
	}
	return nil
}

func launchApp(cfg config, readyDir string) (*exec.Cmd, error) {
	app := exec.Command(cfg.AppPath, "--user-data-dir="+cfg.ProfileDir)
	if readyDir != "" {
		app.Env = append(os.Environ(), "THEIA_UPDATE_READY_DIRECTORY="+readyDir)
	}
	return app, app.Start()
}

func checkLaunch(cfg config, readyDir string) error {
	app, err := launchApp(cfg, readyDir)
	if err != nil {
		return err
	}
	exited := make(chan error, 1)
	go func() { exited <- app.Wait() }()

	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	timer := time.NewTimer(45 * time.Second)
	defer timer.Stop()
	for {
		select {
		case err := <-exited:
			return fmt.Errorf("updated Theia exited before it was ready: %v", err)
		case <-timer.C:
			_ = app.Process.Kill()
			<-exited
			return errors.New("updated Theia did not open within 45 seconds")
		case <-ticker.C:
			if ready, err := os.ReadFile(filepath.Join(readyDir, "ready")); err == nil {
				if string(ready) == cfg.Version {
					return nil
				}
				_ = app.Process.Kill()
				<-exited
				return errors.New("the updated window reported the wrong version")
			}
		}
	}
}

func install(cfg config) error {
	if err := verifyFile(cfg.Installer, cfg.InstallerSHA256); err != nil {
		return err
	}
	process, err := syscall.OpenProcess(syscall.SYNCHRONIZE, false, cfg.AppProcessID)
	if err != nil {
		return err
	}
	defer syscall.CloseHandle(process)
	if err := os.WriteFile(cfg.HandoffFile, nil, 0600); err != nil {
		return err
	}
	result, err := syscall.WaitForSingleObject(process, 30_000)
	if err != nil {
		return err
	}
	if result != syscall.WAIT_OBJECT_0 {
		return errors.New("Theia did not exit before installation")
	}

	installDir := filepath.Dir(cfg.AppPath)
	backup, err := os.MkdirTemp(filepath.Dir(installDir), ".theia-update-backup-")
	if err != nil {
		_, _ = launchApp(cfg, "")
		return err
	}
	if err := os.CopyFS(backup, os.DirFS(installDir)); err != nil {
		_ = os.RemoveAll(backup)
		_, _ = launchApp(cfg, "")
		return err
	}

	readyDir, err := os.MkdirTemp(filepath.Dir(cfg.PendingFile), "nsis-ready-")
	if err != nil {
		_ = os.RemoveAll(backup)
		_, _ = launchApp(cfg, "")
		return err
	}
	defer os.RemoveAll(readyDir)

	err = applyUpdate(cfg, installDir, readyDir)
	if err == nil {
		_ = os.RemoveAll(backup)
		_ = os.Remove(cfg.PendingFile)
		return nil
	}

	if removeErr := os.RemoveAll(installDir); removeErr != nil {
		return fmt.Errorf("%w; rollback could not remove the replacement: %v; backup: %s", err, removeErr, backup)
	}
	if restoreErr := os.Rename(backup, installDir); restoreErr != nil {
		return fmt.Errorf("%w; rollback could not restore the backup: %v; backup: %s", err, restoreErr, backup)
	}
	if _, restoreErr := launchApp(cfg, ""); restoreErr != nil {
		return fmt.Errorf("%w; restored Theia failed to reopen: %v", err, restoreErr)
	}
	return err
}

func applyUpdate(cfg config, installDir, readyDir string) error {
	path, err := syscall.UTF16PtrFromString(cfg.Installer)
	if err != nil {
		return err
	}
	// Keep the verified installer open for reading while it runs. This denies
	// modification or replacement between checking it and starting it.
	handle, err := syscall.CreateFile(path, syscall.GENERIC_READ, syscall.FILE_SHARE_READ, nil, syscall.OPEN_EXISTING, 0, 0)
	if err != nil {
		return err
	}
	installer := os.NewFile(uintptr(handle), cfg.Installer)
	defer installer.Close()
	if err := verify(installer, cfg.Installer, cfg.InstallerSHA256); err != nil {
		return err
	}
	setup := exec.Command(cfg.Installer)
	// NSIS reads the entire last argument after /D=, without quotes around the directory.
	setup.SysProcAttr = &syscall.SysProcAttr{
		CmdLine: syscall.EscapeArg(cfg.Installer) + " /S /D=" + installDir,
	}
	if err := setup.Run(); err != nil {
		return fmt.Errorf("NSIS installer failed: %w", err)
	}
	if err := verifyFile(filepath.Join(installDir, "resources", "app.asar"), cfg.BundleSHA256); err != nil {
		return err
	}
	return checkLaunch(cfg, readyDir)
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
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
