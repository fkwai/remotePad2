import AppKit
import Foundation

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
  private var statusItem: NSStatusItem!
  private let menu = NSMenu()
  private let statusMenuItem = NSMenuItem(title: "Checking RemotePad2…", action: nil, keyEquivalent: "")
  private let updateMenuItem = NSMenuItem(title: "Check & Update (Keep Shells)", action: #selector(checkAndUpdate), keyEquivalent: "u")
  private let restartGatewayItem = NSMenuItem(title: "Restart Gateway (Keep Shells)", action: #selector(restartGateway), keyEquivalent: "")
  private let restartBackendItem = NSMenuItem(title: "Restart Backend (Ends Local Shells)…", action: #selector(restartBackend), keyEquivalent: "")

  private let repoPath: String
  private let envPath: String
  private let port: Int
  private let defaultLane: String
  private var busy = false
  private var backendRestartSuggested = false

  override init() {
    let info = Bundle.main.infoDictionary ?? [:]
    let home = FileManager.default.homeDirectoryForCurrentUser.path
    self.repoPath = (info["RemotePadRepoPath"] as? String)
      ?? ProcessInfo.processInfo.environment["REMOTEPAD2_REPO"]
      ?? "\(home)/git/remotePad2"
    self.envPath = (info["RemotePadPath"] as? String)
      ?? "\(home)/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    self.port = Int((info["RemotePadPort"] as? String) ?? "") ?? 6020
    self.defaultLane = (info["RemotePadLane"] as? String) ?? "dev"
    super.init()
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.setActivationPolicy(.accessory)
    statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    if let button = statusItem.button {
      if let image = NSImage(systemSymbolName: "terminal.fill", accessibilityDescription: "RemotePad2") {
        image.isTemplate = true
        button.image = image
      } else {
        button.title = "RP"
      }
      button.toolTip = "RemotePad2"
    }

    menu.delegate = self
    statusMenuItem.isEnabled = false
    menu.addItem(statusMenuItem)
    menu.addItem(.separator())

    let openDev = NSMenuItem(title: "Open RemotePad2 (/\(defaultLane)/)", action: #selector(openDefault), keyEquivalent: "o")
    openDev.target = self
    menu.addItem(openDev)

    let altLane = defaultLane == "dev" ? "main" : "dev"
    let openAlt = NSMenuItem(title: "Open /\(altLane)/", action: #selector(openAlternate), keyEquivalent: "")
    openAlt.target = self
    menu.addItem(openAlt)

    menu.addItem(.separator())

    updateMenuItem.target = self
    restartGatewayItem.target = self
    restartBackendItem.target = self
    menu.addItem(updateMenuItem)
    menu.addItem(restartGatewayItem)
    menu.addItem(restartBackendItem)

    menu.addItem(.separator())

    let logsItem = NSMenuItem(title: "Open Service Logs", action: #selector(openLogs), keyEquivalent: "")
    logsItem.target = self
    menu.addItem(logsItem)

    let quitItem = NSMenuItem(title: "Quit Menu Bar Icon", action: #selector(quitApp), keyEquivalent: "q")
    quitItem.target = self
    menu.addItem(quitItem)

    statusItem.menu = menu
    refreshStatus()
  }

  func menuWillOpen(_ menu: NSMenu) {
    refreshStatus()
  }

  private func runShell(_ executable: String, _ args: [String], cwd: String? = nil) -> (Int32, String) {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: executable)
    process.arguments = args
    if let cwd {
      process.currentDirectoryURL = URL(fileURLWithPath: cwd)
    }
    var env = ProcessInfo.processInfo.environment
    env["PATH"] = envPath
    env["HOME"] = FileManager.default.homeDirectoryForCurrentUser.path
    process.environment = env

    let pipe = Pipe()
    process.standardOutput = pipe
    process.standardError = pipe
    do {
      try process.run()
      process.waitUntilExit()
      let data = pipe.fileHandleForReading.readDataToEndOfFile()
      let text = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
      return (process.terminationStatus, text)
    } catch {
      return (1, error.localizedDescription)
    }
  }

  private func checkGatewayAlive(completion: @escaping (Bool) -> Void) {
    guard let url = URL(string: "http://127.0.0.1:\(port)/_gateway/lanes") else {
      completion(false)
      return
    }
    var request = URLRequest(url: url, timeoutInterval: 1.5)
    request.httpMethod = "GET"
    URLSession.shared.dataTask(with: request) { _, response, _ in
      let ok = (response as? HTTPURLResponse)?.statusCode == 200
      completion(ok)
    }.resume()
  }

  private func refreshStatus() {
    guard !busy else { return }
    checkGatewayAlive { [weak self] alive in
      guard let self else { return }
      DispatchQueue.global(qos: .utility).async {
        let (_, branch) = self.runShell("/usr/bin/env", ["git", "-C", self.repoPath, "branch", "--show-current"])
        let (_, commit) = self.runShell("/usr/bin/env", ["git", "-C", self.repoPath, "rev-parse", "--short", "HEAD"])
        let label = branch.isEmpty ? commit : "\(branch) @ \(commit)"
        let prefix = alive ? "● Running" : "○ Stopped"
        let suffix = self.backendRestartSuggested ? " · restart backend to apply" : ""
        DispatchQueue.main.async {
          if !self.busy {
            self.statusMenuItem.title = "\(prefix) · \(label)\(suffix)"
            self.updateMenuItem.isEnabled = true
            self.restartGatewayItem.isEnabled = true
            self.restartBackendItem.isEnabled = true
          }
        }
      }
    }
  }

  private func setBusy(_ label: String?) {
    DispatchQueue.main.async {
      self.busy = label != nil
      if let label {
        self.statusMenuItem.title = label
      }
      self.updateMenuItem.isEnabled = !self.busy
      self.restartGatewayItem.isEnabled = !self.busy
      self.restartBackendItem.isEnabled = !self.busy
    }
  }

  private func showAlert(title: String, message: String, style: NSAlert.Style = .informational) {
    DispatchQueue.main.async {
      NSApp.activate(ignoringOtherApps: true)
      let alert = NSAlert()
      alert.alertStyle = style
      alert.messageText = title
      alert.informativeText = message
      alert.addButton(withTitle: "OK")
      alert.runModal()
    }
  }

  @objc private func openDefault() {
    if let url = URL(string: "http://127.0.0.1:\(port)/\(defaultLane)/") {
      NSWorkspace.shared.open(url)
    }
  }

  @objc private func openAlternate() {
    let altLane = defaultLane == "dev" ? "main" : "dev"
    if let url = URL(string: "http://127.0.0.1:\(port)/\(altLane)/") {
      NSWorkspace.shared.open(url)
    }
  }

  @objc private func checkAndUpdate() {
    guard !busy else { return }
    setBusy("Checking for updates…")
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let self else { return }
      let (fetchCode, fetchOut) = self.runShell("/usr/bin/env", ["git", "-C", self.repoPath, "fetch", "origin"])
      guard fetchCode == 0 else {
        self.setBusy(nil)
        self.refreshStatus()
        self.showAlert(title: "Update Check Failed", message: fetchOut, style: .warning)
        return
      }
      let (_, branch) = self.runShell("/usr/bin/env", ["git", "-C", self.repoPath, "branch", "--show-current"])
      let target = branch.isEmpty ? "dev" : branch
      let (_, oldHead) = self.runShell("/usr/bin/env", ["git", "-C", self.repoPath, "rev-parse", "HEAD"])
      let (aheadCode, countStr) = self.runShell("/usr/bin/env", ["git", "-C", self.repoPath, "rev-list", "--count", "HEAD..origin/\(target)"])
      guard aheadCode == 0 else {
        self.setBusy(nil)
        self.refreshStatus()
        self.showAlert(title: "Update Check Failed", message: countStr, style: .warning)
        return
      }
      let behind = Int(countStr) ?? 0
      if behind == 0 {
        self.setBusy(nil)
        self.refreshStatus()
        self.showAlert(title: "RemotePad2 is Up to Date", message: "Branch \(target) is already at the latest commit.")
        return
      }

      self.setBusy("Updating (\(behind) new commit\(behind == 1 ? "" : "s"))…")
      let (pullCode, pullOut) = self.runShell("/usr/bin/env", ["git", "-C", self.repoPath, "pull", "--ff-only", "origin", target])
      guard pullCode == 0 else {
        self.setBusy(nil)
        self.refreshStatus()
        self.showAlert(title: "Git Pull Failed", message: pullOut, style: .warning)
        return
      }

      self.setBusy("Installing & building…")
      let (installCode, installOut) = self.runShell("/usr/bin/env", ["pnpm", "install", "--frozen-lockfile"], cwd: self.repoPath)
      guard installCode == 0 else {
        self.setBusy(nil)
        self.refreshStatus()
        self.showAlert(title: "pnpm install Failed", message: installOut, style: .warning)
        return
      }
      let (buildCode, buildOut) = self.runShell("/usr/bin/env", ["pnpm", "build"], cwd: self.repoPath)
      guard buildCode == 0 else {
        self.setBusy(nil)
        self.refreshStatus()
        self.showAlert(title: "pnpm build Failed", message: buildOut, style: .warning)
        return
      }

      let (_, changedFiles) = self.runShell("/usr/bin/env", ["git", "-C", self.repoPath, "diff", "--name-only", "\(oldHead)..HEAD"])
      let serverChanged = changedFiles.split(separator: "\n").contains {
        $0.hasPrefix("apps/server/") || $0.hasPrefix("packages/protocol/")
      }
      if serverChanged {
        self.backendRestartSuggested = true
      }

      self.setBusy(nil)
      self.refreshStatus()
      if serverChanged {
        self.showAlert(
          title: "RemotePad2 Updated",
          message: "Pulled \(behind) commit(s) and rebuilt.\n\nFrontend updates apply on browser refresh. Backend files also changed — click 'Restart Backend' when you are ready to end local shells."
        )
      } else {
        self.showAlert(
          title: "RemotePad2 Updated",
          message: "Pulled \(behind) commit(s) and rebuilt.\n\nRefresh your browser tab to load the new UI. Running shells were kept alive."
        )
      }
    }
  }

  @objc private func restartGateway() {
    guard !busy else { return }
    setBusy("Restarting gateway…")
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let self else { return }
      let (code, output) = self.runShell("/usr/bin/env", ["pnpm", "service", "restart"], cwd: self.repoPath)
      self.setBusy(nil)
      self.refreshStatus()
      if code != 0 {
        self.showAlert(title: "Restart Gateway Failed", message: output, style: .warning)
      }
    }
  }

  @objc private func restartBackend() {
    guard !busy else { return }
    NSApp.activate(ignoringOtherApps: true)
    let confirm = NSAlert()
    confirm.alertStyle = .warning
    confirm.messageText = "Restart Local Backend?"
    confirm.informativeText = "This ends running local PTY shells on this Mac so the updated backend takes effect. Remote SSH workers remain alive."
    confirm.addButton(withTitle: "Restart Backend")
    confirm.addButton(withTitle: "Cancel")
    guard confirm.runModal() == .alertFirstButtonReturn else { return }

    setBusy("Restarting backend…")
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let self else { return }
      let (code, output) = self.runShell("/usr/bin/env", ["pnpm", "service", "restart-backend"], cwd: self.repoPath)
      if code == 0 {
        self.backendRestartSuggested = false
      }
      self.setBusy(nil)
      self.refreshStatus()
      if code != 0 {
        self.showAlert(title: "Restart Backend Failed", message: output, style: .warning)
      }
    }
  }

  @objc private func openLogs() {
    let logFile = FileManager.default.homeDirectoryForCurrentUser.path + "/.remotepad2/run/service.log"
    if FileManager.default.fileExists(atPath: logFile) {
      NSWorkspace.shared.open(URL(fileURLWithPath: logFile))
    } else {
      showAlert(title: "No Service Logs Yet", message: "Expected log file at:\n\(logFile)\n\nRun `pnpm service install` first to start the resident service.")
    }
  }

  @objc private func quitApp() {
    NSApp.terminate(nil)
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
