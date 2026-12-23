import AppKit
import Foundation

private struct ReleaseInfo: Decodable {
  let version: String?
  let channel: String?
  let commit: String?
  let fullCommit: String?
}

private struct ReleaseManifest: Decodable {
  let version: String
  let channel: String
  let commit: String
  let fullCommit: String
  let runtimeAsset: String
  let runtimeSha256: String
  let appAsset: String
  let appSha256: String
  let appBundleName: String?
}

private struct SavedMachine: Decodable {
  let id: String?
  let name: String
  let command: String
}

private struct SshHostsResponse: Decodable {
  let hosts: [String]?
  let saved: [SavedMachine]?
  let connected: [String]?
}

private func expandHome(_ raw: String, home: String) -> String {
  if raw == "~" { return home }
  if raw.hasPrefix("~/") { return home + String(raw.dropFirst()) }
  return raw
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
  private var statusItem: NSStatusItem!
  private let menu = NSMenu()
  private let statusMenuItem = NSMenuItem(title: "Checking…", action: nil, keyEquivalent: "")
  private let remoteAnchorSeparator = NSMenuItem.separator()
  private var remoteMenuItems: [NSMenuItem] = []
  private let updateMenuItem = NSMenuItem(title: "Update", action: #selector(checkAndUpdate), keyEquivalent: "u")
  private let restartGatewayItem = NSMenuItem(title: "Restart Gateway", action: #selector(restartGateway), keyEquivalent: "")
  private let restartBackendItem = NSMenuItem(title: "Restart Backend…", action: #selector(restartBackend), keyEquivalent: "")

  private let home = FileManager.default.homeDirectoryForCurrentUser.path
  private let standalone: Bool
  private let appName: String
  private let repoPath: String
  private let githubRepo: String
  private let releaseTag: String
  private let envPath: String
  private let port: Int
  private let channel: String
  private let appBaseDir: String
  private let runDir: String
  private let serviceLabel: String
  private var busy = false
  private var backendRestartSuggested = false

  private var currentAppDir: String { "\(appBaseDir)/current" }
  private var activeRoot: String { standalone ? currentAppDir : repoPath }

  override init() {
    let info = Bundle.main.infoDictionary ?? [:]
    let homeDir = FileManager.default.homeDirectoryForCurrentUser.path
    let mode = (info["RemotePadMode"] as? String) ?? ((info["RemotePadRepoPath"] as? String) == nil ? "standalone" : "repo")
    let ch = (info["RemotePadChannel"] as? String) ?? (info["RemotePadLane"] as? String) ?? "dev"
    let isDev = ch == "dev"
    self.standalone = mode == "standalone"
    self.channel = ch
    self.appName = (info["RemotePadAppName"] as? String)
      ?? (info["CFBundleDisplayName"] as? String)
      ?? (isDev ? "RemotePad2 Dev" : "RemotePad2")
    self.repoPath = (info["RemotePadRepoPath"] as? String)
      ?? ProcessInfo.processInfo.environment["REMOTEPAD2_REPO"]
      ?? "\(homeDir)/git/remotePad2"
    self.githubRepo = (info["RemotePadGitHubRepo"] as? String) ?? "fkwai/remotePad2"
    self.releaseTag = (info["RemotePadReleaseTag"] as? String) ?? (isDev ? "dev-macos" : "latest")
    self.envPath = (info["RemotePadPath"] as? String)
      ?? "\(homeDir)/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    self.port = Int((info["RemotePadPort"] as? String) ?? "") ?? (isDev ? 6022 : 6020)
    let defaultBase = isDev ? "\(homeDir)/.remotepad2-dev" : "\(homeDir)/.remotepad2"
    self.appBaseDir = expandHome((info["RemotePadAppDir"] as? String) ?? "\(defaultBase)/app", home: homeDir)
    self.runDir = expandHome((info["RemotePadRunDir"] as? String) ?? "\(defaultBase)/run", home: homeDir)
    self.serviceLabel = (info["RemotePadServiceLabel"] as? String) ?? (isDev ? "cc.remotepad2.dev" : "cc.remotepad2.main")
    super.init()
  }

  private func makeMenuBarIcon(alive: Bool) -> NSImage {
    let size = NSSize(width: 18, height: 18)
    let isDev = channel == "dev"
    let image = NSImage(size: size, flipped: false) { _ in
      let color = NSColor.labelColor.withAlphaComponent(alive ? 1.0 : 0.42)
      color.setStroke()
      color.setFill()

      // Bento workbench layout (left files rail + right editor/terminal panes)
      // Release (main): solid filled tiles; Dev (dev): crisp wireframe tiles + corner dot
      if isDev {
        let leftPane = NSBezierPath(roundedRect: NSRect(x: 2.0, y: 3.0, width: 3.8, height: 12.0), xRadius: 1.1, yRadius: 1.1)
        let topRight = NSBezierPath(roundedRect: NSRect(x: 7.4, y: 9.8, width: 8.6, height: 5.2), xRadius: 1.1, yRadius: 1.1)
        let bottomRight = NSBezierPath(roundedRect: NSRect(x: 7.4, y: 3.0, width: 8.6, height: 5.2), xRadius: 1.1, yRadius: 1.1)
        for pane in [leftPane, topRight, bottomRight] {
          pane.lineWidth = 1.25
          pane.stroke()
        }
        let devDot = NSBezierPath(ovalIn: NSRect(x: 12.4, y: 11.4, width: 2.0, height: 2.0))
        devDot.fill()
      } else {
        let leftPane = NSBezierPath(roundedRect: NSRect(x: 1.5, y: 2.5, width: 4.5, height: 13.0), xRadius: 1.4, yRadius: 1.4)
        let topRight = NSBezierPath(roundedRect: NSRect(x: 7.5, y: 9.75, width: 9.0, height: 5.75), xRadius: 1.4, yRadius: 1.4)
        let bottomRight = NSBezierPath(roundedRect: NSRect(x: 7.5, y: 2.5, width: 9.0, height: 5.75), xRadius: 1.4, yRadius: 1.4)
        leftPane.fill()
        topRight.fill()
        bottomRight.fill()
      }
      return true
    }
    image.isTemplate = true
    return image
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.setActivationPolicy(.accessory)
    statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    if let button = statusItem.button {
      button.image = makeMenuBarIcon(alive: true)
      button.toolTip = appName
    }

    menu.delegate = self
    statusMenuItem.isEnabled = false
    menu.addItem(statusMenuItem)
    menu.addItem(.separator())

    let openItem = NSMenuItem(title: "Open Local", action: #selector(openApp), keyEquivalent: "o")
    openItem.target = self
    menu.addItem(openItem)

    menu.addItem(remoteAnchorSeparator)

    updateMenuItem.target = self
    restartGatewayItem.target = self
    restartBackendItem.target = self
    menu.addItem(updateMenuItem)
    menu.addItem(restartGatewayItem)
    menu.addItem(restartBackendItem)

    menu.addItem(.separator())

    let logsItem = NSMenuItem(title: "Logs", action: #selector(openLogs), keyEquivalent: "")
    logsItem.target = self
    menu.addItem(logsItem)

    let quitItem = NSMenuItem(title: "Quit", action: #selector(quitApp), keyEquivalent: "q")
    quitItem.target = self
    menu.addItem(quitItem)

    statusItem.menu = menu
    updateRemoteMenu(saved: readSavedMachinesFromDisk(), connected: [], configHosts: [])
    refreshStatus()
  }

  func menuWillOpen(_ menu: NSMenu) {
    refreshStatus()
    refreshRemoteMachines()
  }

  private func runShell(_ executable: String, _ args: [String], cwd: String? = nil, extraEnv: [String: String] = [:]) -> (Int32, String) {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: executable)
    process.arguments = args
    if let cwd {
      process.currentDirectoryURL = URL(fileURLWithPath: cwd)
    }
    var env = ProcessInfo.processInfo.environment
    env["PATH"] = envPath
    env["HOME"] = home
    for (k, v) in extraEnv { env[k] = v }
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

  private func serviceEnv() -> [String: String] {
    [
      "REMOTEPAD2_APP_ROOT": activeRoot,
      "REMOTEPAD2_CHANNEL": channel,
      "REMOTEPAD2_GATEWAY_PORT": String(port),
      "REMOTEPAD2_RUN_DIR": runDir,
      "REMOTEPAD2_SERVICE_LABEL": serviceLabel,
    ]
  }

  private func readLocalRelease() -> ReleaseInfo? {
    let path = "\(currentAppDir)/release.json"
    guard let data = FileManager.default.contents(atPath: path) else { return nil }
    return try? JSONDecoder().decode(ReleaseInfo.self, from: data)
  }

  private func readSavedMachinesFromDisk() -> [SavedMachine] {
    let path = "\(home)/.remotepad2/ssh-machines.json"
    guard let data = FileManager.default.contents(atPath: path) else { return [] }
    return (try? JSONDecoder().decode([SavedMachine].self, from: data)) ?? []
  }

  private func refreshRemoteMachines() {
    let diskSaved = readSavedMachinesFromDisk()
    guard let url = URL(string: "http://127.0.0.1:\(port)/\(channel)/api/ssh/hosts") else {
      DispatchQueue.main.async {
        self.updateRemoteMenu(saved: diskSaved, connected: [], configHosts: [])
      }
      return
    }
    var request = URLRequest(url: url, timeoutInterval: 1.5)
    request.httpMethod = "GET"
    URLSession.shared.dataTask(with: request) { [weak self] data, response, _ in
      guard let self else { return }
      if let data,
         (response as? HTTPURLResponse)?.statusCode == 200,
         let payload = try? JSONDecoder().decode(SshHostsResponse.self, from: data) {
        let saved = payload.saved ?? diskSaved
        let connected = Set(payload.connected ?? [])
        let hosts = payload.hosts ?? []
        DispatchQueue.main.async {
          self.updateRemoteMenu(saved: saved, connected: connected, configHosts: hosts)
        }
      } else {
        DispatchQueue.main.async {
          self.updateRemoteMenu(saved: diskSaved, connected: [], configHosts: [])
        }
      }
    }.resume()
  }

  private func updateRemoteMenu(saved: [SavedMachine], connected: Set<String>, configHosts: [String]) {
    for item in remoteMenuItems {
      menu.removeItem(item)
    }
    remoteMenuItems.removeAll()

    var items: [NSMenuItem] = []
    var listedCommands = Set<String>()

    let sortedSaved = saved.sorted { a, b in
      let ac = connected.contains(a.command)
      let bc = connected.contains(b.command)
      if ac != bc { return ac }
      return a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
    }

    for machine in sortedSaved {
      let isConn = connected.contains(machine.command)
      let prefix = isConn ? "● " : "○ "
      let item = NSMenuItem(title: "\(prefix)\(machine.name)", action: #selector(openRemote(_:)), keyEquivalent: "")
      item.target = self
      item.representedObject = machine.command
      item.toolTip = machine.command
      items.append(item)
      listedCommands.insert(machine.command)
    }

    for host in connected.sorted() where !listedCommands.contains(host) {
      let item = NSMenuItem(title: "● \(host)", action: #selector(openRemote(_:)), keyEquivalent: "")
      item.target = self
      item.representedObject = host
      item.toolTip = host
      items.append(item)
      listedCommands.insert(host)
    }

    let extraConfig = configHosts.filter { !listedCommands.contains($0) }
    if !extraConfig.isEmpty {
      let sub = NSMenu()
      for alias in extraConfig {
        let entry = NSMenuItem(title: alias, action: #selector(openRemote(_:)), keyEquivalent: "")
        entry.target = self
        entry.representedObject = alias
        sub.addItem(entry)
      }
      let parent = NSMenuItem(title: "SSH Config", action: nil, keyEquivalent: "")
      parent.submenu = sub
      items.append(parent)
    }

    guard !items.isEmpty else { return }

    let anchorIndex = menu.index(of: remoteAnchorSeparator)
    guard anchorIndex >= 0 else { return }

    let header = NSMenuItem(title: "Remote Machines", action: nil, keyEquivalent: "")
    header.isEnabled = false
    let section: [NSMenuItem] = [.separator(), header] + items
    for (offset, item) in section.enumerated() {
      menu.insertItem(item, at: anchorIndex + offset)
      remoteMenuItems.append(item)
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
        let label: String
        if self.standalone {
          if let info = self.readLocalRelease() {
            let ch = info.channel ?? self.channel
            let sha = info.commit ?? "installed"
            if ch == "main", let ver = info.version, !ver.isEmpty {
              label = "v\(ver)"
            } else {
              label = "\(ch) @ \(sha)"
            }
          } else {
            label = "not installed"
          }
        } else {
          let (_, branch) = self.runShell("/usr/bin/env", ["git", "-C", self.repoPath, "branch", "--show-current"])
          let (_, commit) = self.runShell("/usr/bin/env", ["git", "-C", self.repoPath, "rev-parse", "--short", "HEAD"])
          label = branch.isEmpty ? commit : "\(branch) @ \(commit)"
        }
        let prefix = alive ? "●" : "○ Stopped ·"
        let suffix = self.backendRestartSuggested ? " · Restart needed" : ""
        DispatchQueue.main.async {
          self.statusItem.button?.image = self.makeMenuBarIcon(alive: alive)
          if !self.busy {
            self.statusMenuItem.title = "\(prefix) \(label)\(suffix)"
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

  @objc private func openApp() {
    if let url = URL(string: "http://127.0.0.1:\(port)/\(channel)/") {
      NSWorkspace.shared.open(url)
    }
  }

  @objc private func openRemote(_ sender: NSMenuItem) {
    guard let target = sender.representedObject as? String, !target.isEmpty else { return }
    var components = URLComponents(string: "http://127.0.0.1:\(port)/\(channel)/")
    components?.queryItems = [URLQueryItem(name: "ssh", value: target)]
    if let url = components?.url {
      NSWorkspace.shared.open(url)
    }
  }

  private func verifySha256(file: String, expected: String) -> Bool {
    let (code, output) = runShell("/usr/bin/shasum", ["-a", "256", file])
    guard code == 0, let actual = output.split(separator: " ").first else { return false }
    return String(actual).lowercased() == expected.lowercased()
  }

  private func updateStandalone() {
    let baseURL = releaseTag == "latest"
      ? "https://github.com/\(githubRepo)/releases/latest/download"
      : "https://github.com/\(githubRepo)/releases/download/\(releaseTag)"
    let (mCode, mBody) = runShell("/usr/bin/curl", ["-fsSL", "--max-time", "20", "\(baseURL)/manifest.json"])
    guard mCode == 0, let data = mBody.data(using: .utf8),
          let manifest = try? JSONDecoder().decode(ReleaseManifest.self, from: data) else {
      setBusy(nil)
      refreshStatus()
      showAlert(title: "Update Check Failed", message: mBody.isEmpty ? "Could not fetch release manifest." : mBody, style: .warning)
      return
    }

    let local = readLocalRelease()
    let appShaPath = "\(appBaseDir)/.app-sha256"
    let localAppSha = (try? String(contentsOfFile: appShaPath, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let runtimeNeedsUpdate = local?.fullCommit != manifest.fullCommit
    let appNeedsUpdate = !manifest.appSha256.isEmpty && localAppSha != manifest.appSha256

    if !runtimeNeedsUpdate && !appNeedsUpdate {
      setBusy(nil)
      refreshStatus()
      showAlert(title: "Up to Date", message: "\(appName) is already at \(manifest.channel) @ \(manifest.commit).")
      return
    }

    let tmpDir = "\(NSTemporaryDirectory())rp2-update-\(UUID().uuidString)"
    defer { try? FileManager.default.removeItem(atPath: tmpDir) }
    try? FileManager.default.createDirectory(atPath: tmpDir, withIntermediateDirectories: true)
    try? FileManager.default.createDirectory(atPath: appBaseDir, withIntermediateDirectories: true)

    if runtimeNeedsUpdate {
      setBusy("Downloading \(manifest.commit)…")
      let archive = "\(tmpDir)/\(manifest.runtimeAsset)"
      let (dlCode, dlOut) = runShell("/usr/bin/curl", ["-fsSL", "--max-time", "120", "-o", archive, "\(baseURL)/\(manifest.runtimeAsset)"])
      guard dlCode == 0 else {
        setBusy(nil); refreshStatus()
        showAlert(title: "Download Failed", message: dlOut, style: .warning)
        return
      }
      guard verifySha256(file: archive, expected: manifest.runtimeSha256) else {
        setBusy(nil); refreshStatus()
        showAlert(title: "Checksum Mismatch", message: "Downloaded runtime failed SHA-256 verification.", style: .warning)
        return
      }

      setBusy("Installing \(manifest.commit)…")
      let stageDir = "\(tmpDir)/stage"
      try? FileManager.default.createDirectory(atPath: stageDir, withIntermediateDirectories: true)
      let (tarCode, tarOut) = runShell("/usr/bin/tar", ["-xzf", archive, "-C", stageDir])
      guard tarCode == 0 else {
        setBusy(nil); refreshStatus()
        showAlert(title: "Extract Failed", message: tarOut, style: .warning)
        return
      }

      let destDir = "\(appBaseDir)/\(manifest.commit)"
      try? FileManager.default.removeItem(atPath: destDir)
      do {
        try FileManager.default.moveItem(atPath: stageDir, toPath: destDir)
      } catch {
        setBusy(nil); refreshStatus()
        showAlert(title: "Install Failed", message: error.localizedDescription, style: .warning)
        return
      }

      let _ = runShell("/bin/ln", ["-sfn", destDir, currentAppDir])
      let servicePlist = "\(home)/Library/LaunchAgents/\(serviceLabel).plist"
      if !FileManager.default.fileExists(atPath: servicePlist) {
        let _ = runService("install")
      }
      backendRestartSuggested = true

      // Keep current + 1 previous version for rollback
      if let entries = try? FileManager.default.contentsOfDirectory(atPath: appBaseDir) {
        let oldCommit = local?.commit
        for name in entries where name != "current" && name != manifest.commit && name != oldCommit && !name.hasPrefix(".") {
          try? FileManager.default.removeItem(atPath: "\(appBaseDir)/\(name)")
        }
      }
    }

    if appNeedsUpdate {
      setBusy("Updating menu bar icon…")
      let zipFile = "\(tmpDir)/\(manifest.appAsset)"
      let (dlCode, dlOut) = runShell("/usr/bin/curl", ["-fsSL", "--max-time", "60", "-o", zipFile, "\(baseURL)/\(manifest.appAsset)"])
      guard dlCode == 0, verifySha256(file: zipFile, expected: manifest.appSha256) else {
        setBusy(nil); refreshStatus()
        showAlert(title: "Icon Update Failed", message: dlOut.isEmpty ? "Checksum mismatch." : dlOut, style: .warning)
        return
      }
      let appStage = "\(tmpDir)/app-stage"
      try? FileManager.default.createDirectory(atPath: appStage, withIntermediateDirectories: true)
      let (uzCode, uzOut) = runShell("/usr/bin/ditto", ["-xk", zipFile, appStage])
      let bundleName = manifest.appBundleName ?? "\(appName).app"
      let extractedApp = "\(appStage)/\(bundleName)"
      guard uzCode == 0, FileManager.default.fileExists(atPath: extractedApp) else {
        setBusy(nil); refreshStatus()
        showAlert(title: "Icon Extract Failed", message: uzOut, style: .warning)
        return
      }
      let targetApp = "\(home)/Applications/\(appName).app"
      try? FileManager.default.createDirectory(atPath: "\(home)/Applications", withIntermediateDirectories: true)
      try? FileManager.default.removeItem(atPath: targetApp)
      try? FileManager.default.moveItem(atPath: extractedApp, toPath: targetApp)
      let _ = runShell("/usr/bin/plutil", ["-replace", "RemotePadPath", "-string", envPath, "\(targetApp)/Contents/Info.plist"])
      let _ = runShell("/usr/bin/xattr", ["-dr", "com.apple.quarantine", targetApp])
      let _ = runShell("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", targetApp])
      try? manifest.appSha256.write(toFile: appShaPath, atomically: true, encoding: .utf8)

      DispatchQueue.main.async {
        let _ = self.runShell("/usr/bin/open", ["-n", targetApp])
        NSApp.terminate(nil)
      }
      return
    }

    setBusy(nil)
    refreshStatus()
    showAlert(
      title: "Updated to \(manifest.commit)",
      message: "Refresh browser for UI. Click 'Restart Backend…' when ready to apply backend changes."
    )
  }

  private func rebuildMenuBarInPlace() -> (Bool, String) {
    guard let executablePath = Bundle.main.executablePath else {
      return (false, "Could not locate current app executable.")
    }
    let source = "\(repoPath)/apps/macos/MenuBar.swift"
    let tmpBin = "\(NSTemporaryDirectory())rp2-menubar-\(UUID().uuidString)"
    defer { try? FileManager.default.removeItem(atPath: tmpBin) }
    let (code, output) = runShell("/usr/bin/env", ["swiftc", "-O", "-framework", "AppKit", source, "-o", tmpBin])
    guard code == 0 else { return (false, output) }
    do {
      try? FileManager.default.removeItem(atPath: executablePath)
      try FileManager.default.moveItem(atPath: tmpBin, toPath: executablePath)
    } catch {
      return (false, error.localizedDescription)
    }
    let _ = runShell("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", Bundle.main.bundlePath])
    return (true, "")
  }

  private func updateFromRepo() {
    let (fetchCode, fetchOut) = runShell("/usr/bin/env", ["git", "-C", repoPath, "fetch", "origin"])
    guard fetchCode == 0 else {
      setBusy(nil); refreshStatus()
      showAlert(title: "Update Failed", message: fetchOut, style: .warning)
      return
    }
    let (_, branch) = runShell("/usr/bin/env", ["git", "-C", repoPath, "branch", "--show-current"])
    let target = branch.isEmpty ? "dev" : branch
    let (_, oldHead) = runShell("/usr/bin/env", ["git", "-C", repoPath, "rev-parse", "HEAD"])
    let (aheadCode, countStr) = runShell("/usr/bin/env", ["git", "-C", repoPath, "rev-list", "--count", "HEAD..origin/\(target)"])
    guard aheadCode == 0 else {
      setBusy(nil); refreshStatus()
      showAlert(title: "Update Failed", message: countStr, style: .warning)
      return
    }
    let behind = Int(countStr) ?? 0
    if behind == 0 {
      setBusy(nil); refreshStatus()
      showAlert(title: "Up to Date", message: "Branch \(target) is at the latest commit.")
      return
    }

    setBusy("Updating (\(behind))…")
    let (pullCode, pullOut) = runShell("/usr/bin/env", ["git", "-C", repoPath, "pull", "--ff-only", "origin", target])
    guard pullCode == 0 else {
      setBusy(nil); refreshStatus()
      showAlert(title: "Git Pull Failed", message: pullOut, style: .warning)
      return
    }
    setBusy("Building…")
    let (installCode, installOut) = runShell("/usr/bin/env", ["pnpm", "install", "--frozen-lockfile"], cwd: repoPath)
    guard installCode == 0 else {
      setBusy(nil); refreshStatus()
      showAlert(title: "pnpm install Failed", message: installOut, style: .warning)
      return
    }
    let (buildCode, buildOut) = runShell("/usr/bin/env", ["pnpm", "build"], cwd: repoPath)
    guard buildCode == 0 else {
      setBusy(nil); refreshStatus()
      showAlert(title: "pnpm build Failed", message: buildOut, style: .warning)
      return
    }

    let (_, changedFiles) = runShell("/usr/bin/env", ["git", "-C", repoPath, "diff", "--name-only", "\(oldHead)..HEAD"])
    let changedList = changedFiles.split(separator: "\n")
    let serverChanged = changedList.contains {
      $0.hasPrefix("apps/server/") || $0.hasPrefix("packages/protocol/")
    }
    let menubarChanged = changedList.contains {
      $0.hasPrefix("apps/macos/")
    }
    if serverChanged { backendRestartSuggested = true }

    if menubarChanged {
      setBusy("Rebuilding menu bar…")
      let (ok, err) = rebuildMenuBarInPlace()
      if ok {
        let bundlePath = Bundle.main.bundlePath
        DispatchQueue.main.async {
          let _ = self.runShell("/usr/bin/open", ["-n", bundlePath])
          NSApp.terminate(nil)
        }
        return
      } else {
        setBusy(nil); refreshStatus()
        showAlert(title: "Menu Bar Rebuild Failed", message: err, style: .warning)
        return
      }
    }

    setBusy(nil)
    refreshStatus()
    showAlert(
      title: "Updated (\(behind))",
      message: serverChanged
        ? "Refresh browser for UI. Click 'Restart Backend…' when ready."
        : "Refresh browser for new UI. Running shells were kept."
    )
  }

  @objc private func checkAndUpdate() {
    guard !busy else { return }
    setBusy("Checking…")
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let self else { return }
      if self.standalone { self.updateStandalone() } else { self.updateFromRepo() }
    }
  }

  private func runService(_ action: String) -> (Int32, String) {
    let script = "\(activeRoot)/scripts/service.mjs"
    return runShell("/usr/bin/env", ["node", script, action], extraEnv: serviceEnv())
  }

  @objc private func restartGateway() {
    guard !busy else { return }
    setBusy("Restarting gateway…")
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let self else { return }
      let (code, output) = self.runService("restart")
      self.setBusy(nil)
      self.refreshStatus()
      if code != 0 {
        self.showAlert(title: "Restart Failed", message: output, style: .warning)
      }
    }
  }

  @objc private func restartBackend() {
    guard !busy else { return }
    NSApp.activate(ignoringOtherApps: true)
    let confirm = NSAlert()
    confirm.alertStyle = .warning
    confirm.messageText = "Restart \(appName) Backend?"
    confirm.informativeText = "Local shells in \(appName) will close. Remote SSH workers stay alive."
    confirm.addButton(withTitle: "Restart")
    confirm.addButton(withTitle: "Cancel")
    guard confirm.runModal() == .alertFirstButtonReturn else { return }

    setBusy("Restarting backend…")
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let self else { return }
      let (code, output) = self.runService("restart-backend")
      if code == 0 { self.backendRestartSuggested = false }
      self.setBusy(nil)
      self.refreshStatus()
      if code != 0 {
        self.showAlert(title: "Restart Failed", message: output, style: .warning)
      }
    }
  }

  @objc private func openLogs() {
    let logFile = "\(runDir)/service.log"
    if FileManager.default.fileExists(atPath: logFile) {
      NSWorkspace.shared.open(URL(fileURLWithPath: logFile))
    } else {
      showAlert(title: "No Logs Yet", message: "Log file not found:\n\(logFile)")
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
