import Capacitor
import CryptoKit
import LocalAuthentication
import Security
import UIKit

@objc(LifeBiometricsPlugin)
final class LifeBiometricsPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "LifeBiometricsPlugin"
    let jsName = "LifeBiometrics"
    let pluginMethods = [
        CAPPluginMethod(#selector(status(_:))),
        CAPPluginMethod(#selector(save(_:))),
        CAPPluginMethod(#selector(read(_:))),
        CAPPluginMethod(#selector(remove(_:))),
        CAPPluginMethod(#selector(reveal(_:)))
    ]

    // Keep blocking Keychain work off the UI thread. Only this queue owns pending.
    private let queue = DispatchQueue(label: "com.life.mobile.biometric-session")
    private var pending: (scope: String, context: LAContext, call: CAPPluginCall)?

    // On device the representation is a Secure Enclave handle, never the private key.
    // Keep the old Keychain slot so logout also removes pre-upgrade token records.
    private struct Credential: Codable {
        let userId: String
        let signingKey: Data
    }

    private func withScope(_ call: CAPPluginCall, perform: @escaping (String) -> Void) {
        guard let scope = call.getString("scope"), !scope.isEmpty else {
            return call.reject("Missing scope", "FAILED")
        }
        queue.async { perform(scope) }
    }

    private func query(_ scope: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.life.mobile.biometric-session.v1",
            kSecAttrAccount as String: scope
        ]
    }

    @objc func status(_ call: CAPPluginCall) {
        withScope(call) { scope in
            let context = LAContext()
            let available = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
            let kind: String
            switch context.biometryType {
            case .faceID: kind = "face"
            case .touchID: kind = "fingerprint"
            default: kind = "biometric"
            }
            // Probe metadata only. Never present Face ID merely for visiting Settings.
            context.interactionNotAllowed = true
            var request = self.query(scope)
            request[kSecUseAuthenticationContext as String] = context
            request[kSecReturnAttributes as String] = true
            var attributes: CFTypeRef?
            let result = SecItemCopyMatching(request as CFDictionary, &attributes)
            guard [errSecSuccess, errSecInteractionNotAllowed, errSecItemNotFound].contains(result) else {
                return call.reject("Keychain unavailable", "UNAVAILABLE")
            }
            call.resolve(["available": available, "kind": kind, "saved": result != errSecItemNotFound])
        }
    }

    private func authenticate(_ call: CAPPluginCall, reason: String, perform: @escaping (String, LAContext) -> Void) {
        withScope(call) { scope in
            guard self.pending == nil else { return call.reject("Already authenticating", "FAILED") }
            let context = LAContext()
            context.localizedFallbackTitle = ""
            self.pending = (scope, context, call)
            context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) { success, error in
                self.queue.async {
                    // A logout or background transition may already have cancelled this prompt.
                    guard self.pending?.context === context else { return }
                    self.pending = nil
                    defer { context.invalidate() }
                    guard success else {
                        switch (error as? LAError)?.code {
                        case .userCancel, .userFallback, .systemCancel, .appCancel:
                            return call.reject("Cancelled", "CANCELLED")
                        case .biometryNotEnrolled, .biometryNotAvailable, .biometryLockout, .passcodeNotSet:
                            return call.reject("Biometrics unavailable", "UNAVAILABLE")
                        default:
                            return call.reject("Authentication failed", "FAILED")
                        }
                    }
                    // The Keychain must verify this same fresh context without a second prompt.
                    context.interactionNotAllowed = true
                    perform(scope, context)
                }
            }
        }
    }

    @objc func save(_ call: CAPPluginCall) {
        guard let userId = call.getString("userId"), let id = Int64(userId), id > 0, String(id) == userId else {
            return call.reject("Invalid account", "FAILED")
        }
        authenticate(call, reason: "确认开启快速登录") { scope, context in
            #if targetEnvironment(simulator)
            let key = P256.Signing.PrivateKey()
            let credential = Credential(userId: userId, signingKey: key.rawRepresentation)
            #else
            guard let keyACL = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
                                                              [.privateKeyUsage, .biometryCurrentSet], nil),
                  let key = try? SecureEnclave.P256.Signing.PrivateKey(accessControl: keyACL, authenticationContext: context) else {
                return call.reject("Could not create device key", "UNAVAILABLE")
            }
            let credential = Credential(userId: userId, signingKey: key.dataRepresentation)
            #endif
            guard let acl = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
                                                          .biometryCurrentSet, nil),
                  let data = try? JSONEncoder().encode(credential),
                  self.deleteItem(scope) else { return call.reject("Keychain unavailable", "FAILED") }
            var item = self.query(scope)
            item[kSecAttrAccessControl as String] = acl
            item[kSecUseAuthenticationContext as String] = context
            item[kSecValueData as String] = data
            guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else {
                return call.reject("Could not save device key", "FAILED")
            }
            call.resolve(["publicKey": key.publicKey.x963Representation.base64EncodedString()])
        }
    }

    @objc func read(_ call: CAPPluginCall) {
        guard let challenge = call.getString("challenge"), challenge.utf8.count == 64,
              challenge.allSatisfy({ $0.isASCII && $0.isHexDigit && !$0.isUppercase }) else {
            return call.reject("Invalid login challenge", "FAILED")
        }
        authenticate(call, reason: "验证身份以继续使用账目") { scope, context in
            var request = self.query(scope)
            request[kSecUseAuthenticationContext as String] = context
            request[kSecReturnData as String] = true
            var data: CFTypeRef?
            let result = SecItemCopyMatching(request as CFDictionary, &data)
            if result == errSecItemNotFound || result == errSecAuthFailed {
                return call.reject("Device key invalidated", "INVALIDATED")
            }
            guard result == errSecSuccess else { return call.reject("Keychain unavailable", "UNAVAILABLE") }
            guard let bytes = data as? Data, let credential = try? JSONDecoder().decode(Credential.self, from: bytes) else {
                // Old token-only records require one password login to register a device key.
                return call.reject("Device registration required", "INVALIDATED")
            }
            #if targetEnvironment(simulator)
            let key = try? P256.Signing.PrivateKey(rawRepresentation: credential.signingKey)
            #else
            let key = try? SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: credential.signingKey,
                                                                authenticationContext: context)
            #endif
            guard let key = key else { return call.reject("Invalid device key", "INVALIDATED") }
            let message = Data(("life-biometric-login-v1:" + challenge).utf8)
            guard let signature = try? key.signature(for: message) else {
                return call.reject("Could not sign login challenge", "UNAVAILABLE")
            }
            call.resolve([
                "userId": credential.userId,
                "publicKey": key.publicKey.x963Representation.base64EncodedString(),
                "signature": signature.derRepresentation.base64EncodedString()
            ])
        }
    }

    private func deleteItem(_ scope: String) -> Bool {
        let result = SecItemDelete(query(scope) as CFDictionary)
        return result == errSecSuccess || result == errSecItemNotFound
    }

    private func cancelPrompt() {
        guard let current = pending else { return }
        pending = nil
        current.context.invalidate()
        current.call.reject("Cancelled", "CANCELLED")
    }

    @objc func remove(_ call: CAPPluginCall) {
        withScope(call) { scope in
            if self.pending?.scope == scope { self.cancelPrompt() }
            guard self.deleteItem(scope) else { return call.reject("Could not remove device key", "FAILED") }
            call.resolve()
        }
    }

    // Mask the app switcher snapshot before suspension. A biometric prompt can
    // cause transient inactivity, but only a genuine background stay starts the timer.
    private var cover: UIView?
    private var backgroundTime: UInt64?
    private var awaitingReveal = false

    override func load() {
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(mask), name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(background), name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(active), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    @MainActor @objc private func mask() {
        guard cover == nil, let window = webView?.window else { return }
        let view = UIView(frame: window.bounds)
        view.backgroundColor = .systemBackground
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.accessibilityViewIsModal = true
        window.addSubview(view)
        cover = view
    }

    @objc private func background() {
        backgroundTime = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)
        queue.async { self.cancelPrompt() }
    }

    @MainActor @objc private func active() {
        if let start = backgroundTime {
            backgroundTime = nil
            awaitingReveal = hasListeners("foreground")
            if awaitingReveal {
                let elapsed = (clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) - start) / 1_000_000
                notifyListeners("foreground", data: ["elapsedMs": elapsed])
            }
        }
        if !awaitingReveal { unmask() }
    }

    @MainActor private func unmask() {
        cover?.removeFromSuperview()
        cover = nil
    }

    @objc func reveal(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.awaitingReveal = false
            if UIApplication.shared.applicationState == .active { self.unmask() }
            call.resolve()
        }
    }
}
