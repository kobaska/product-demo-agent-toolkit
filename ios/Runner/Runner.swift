import Network
import XCTest

// Runs inside the simulator as a UI test, and does what the toolkit asks over HTTP: the
// simulator shares the Mac's loopback and clock. It ends when told to, or when the toolkit, which
// asks for something every few seconds, has gone.
final class Runner: XCTestCase {
  private var app = XCUIApplication(bundleIdentifier: "com.apple.springboard")
  private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
  private var lastAsked = Date()

  func testServe() throws {
    continueAfterFailure = true
    let env = ProcessInfo.processInfo.environment
    let token = try XCTUnwrap(env["DEMO_TOKEN"])
    let port = try XCTUnwrap(env["DEMO_PORT"].flatMap(UInt16.init).flatMap(NWEndpoint.Port.init))
    let parameters = NWParameters.tcp
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: port)
    let listener = try NWListener(using: parameters)
    var over = false
    listener.newConnectionHandler = { connection in
      connection.start(queue: .main)
      Self.receive(connection, Data()) { head, body in
        self.lastAsked = Date()
        guard head.range(of: "authorization: Bearer \(token)", options: .caseInsensitive) != nil
        else { return (401, ["error": "Not allowed."]) }
        let asked = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
        if asked["do"] as? String == "end" { over = true }
        let answer = self.answer(asked)
        return (answer["error"] == nil ? 200 : 400, answer)
      }
    }
    listener.start(queue: .main)
    while !over && Date().timeIntervalSince(lastAsked) < 60 {
      RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }
    RunLoop.main.run(until: Date().addingTimeInterval(0.2))
    listener.cancel()
  }

  private static func receive(
    _ connection: NWConnection, _ before: Data,
    _ answer: @escaping (String, Data) -> (Int, [String: Any])
  ) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { data, _, done, error in
      guard error == nil, let data, !(done && data.isEmpty) else { return connection.cancel() }
      let all = before + data
      guard let gap = all.range(of: Data("\r\n\r\n".utf8)) else {
        return receive(connection, all, answer)
      }
      let head = String(decoding: all[..<gap.lowerBound], as: UTF8.self)
      let length = head.split(separator: "\r\n")
        .first { $0.lowercased().hasPrefix("content-length:") }
        .flatMap { Int($0.dropFirst(15).trimmingCharacters(in: .whitespaces)) } ?? 0
      let body = all[gap.upperBound...]
      if body.count < length { return receive(connection, all, answer) }
      let (status, said) = answer(head, Data(body))
      let json = (try? JSONSerialization.data(withJSONObject: said)) ?? Data("{}".utf8)
      let reply = "HTTP/1.1 \(status) -\r\nContent-Length: \(json.count)\r\nConnection: close\r\n\r\n"
      connection.send(
        content: Data(reply.utf8) + json, completion: .contentProcessed { _ in connection.cancel() })
    }
  }

  private func answer(_ asked: [String: Any]) -> [String: Any] {
    let started = Date().timeIntervalSince1970 * 1000
    var said: [String: Any] = [:]
    switch asked["do"] as? String {
    case "app":
      app = XCUIApplication(bundleIdentifier: asked["bundle"] as? String ?? "")
      said["running"] = app.wait(for: .runningForeground, timeout: 20)
    case "tree":
      var nodes: [[String: Any]] = []
      // Without it in front, what's on screen is the home screen, or an app a link opened.
      let front = app.state == .runningForeground
      said["front"] = front
      do {
        flatten(try (front ? app : springboard).snapshot(), 0, &nodes)
        // A permission prompt belongs to the system, not the app. Looking for one doubles the time.
        if front, asked["alerts"] as? Bool == true {
          let alert = springboard.alerts.firstMatch
          if alert.exists { flatten(try alert.snapshot(), 1, &nodes) }
        }
      } catch { said["error"] = error.localizedDescription }
      said["nodes"] = nodes
    case "cells": said["cells"] = cells(asked["cols"] as? Int ?? 8, asked["rows"] as? Int ?? 18)
    case "touch":
      let strokes = asked["strokes"] as? [[[NSNumber]]] ?? []
      if let error = SynthTouch(strokes) { said["error"] = error }
    case "keys":
      let (text, speed) = (asked["text"] as? String ?? "", asked["perSecond"] as? Int ?? 12)
      if let error = SynthKeys(text, speed) { said["error"] = error }
    case "home": XCUIDevice.shared.press(.home)
    case "ping", "end": break
    default: said["error"] = "The runner doesn't know how to do that."
    }
    said["started"] = started
    said["ended"] = Date().timeIntervalSince1970 * 1000
    return said
  }

  private func flatten(_ node: XCUIElementSnapshot, _ depth: Int, _ nodes: inout [[String: Any]]) {
    let box = node.frame
    nodes.append([
      "type": node.elementType.rawValue, "depth": depth, "label": node.label,
      "id": node.identifier, "value": (node.value as? String) ?? (node.value.map { "\($0)" } ?? ""),
      "placeholder": node.placeholderValue ?? "", "enabled": node.isEnabled,
      "selected": node.isSelected, "focused": focused(node),
      "box": [box.minX, box.minY, box.width, box.height].map { $0.isFinite ? Double($0) : 0 },
    ])
    for child in node.children { flatten(child, depth + 1, &nodes) }
  }

  // XCTest keeps it to itself, so an Xcode that drops it must not end the test.
  private func focused(_ node: XCUIElementSnapshot) -> Bool {
    let (object, key) = (node as AnyObject, "hasKeyboardFocus")
    guard object.responds(to: NSSelectorFromString(key)) else { return false }
    return object.value(forKey: key) as? Bool ?? false
  }

  // How bright each part of the screen is, to tell whether it's still changing.
  private func cells(_ cols: Int, _ rows: Int) -> [Int] {
    guard let picture = XCUIScreen.main.screenshot().image.cgImage else { return [] }
    let fine = 4
    let (width, height) = (cols * fine, rows * fine)
    var grey = [UInt8](repeating: 0, count: width * height)
    grey.withUnsafeMutableBytes { bytes in
      let context = CGContext(
        data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8,
        bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(),
        bitmapInfo: CGImageAlphaInfo.none.rawValue)
      context?.interpolationQuality = .medium
      context?.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
    }
    return grey.map(Int.init)
  }
}
