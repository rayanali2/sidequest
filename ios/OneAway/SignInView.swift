import AuthenticationServices
import CryptoKit
import OneAwayKit
import SwiftUI

/// Sign in with Apple, Google or a code sent by email. One screen, no account to create first.
struct SignInView: View {
    @Environment(SessionStore.self) private var session

    @State private var email = ""
    @State private var code = ""
    @State private var codeSent = false
    @State private var working = false
    @State private var problem: String?
    @State private var appleNonce = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Wordmark().padding(.top, 8)

                VStack(alignment: .leading, spacing: 14) {
                    Text("You’re closer \(Text("than you think.").foregroundStyle(OA.accent))")
                        .oaDisplay(46, relativeTo: .largeTitle)
                        .foregroundStyle(OA.foreground)
                    Text("One ask, routed through a friend to the person who can help.")
                        .font(.oaLG)
                        .foregroundStyle(OA.muted)
                }
                .padding(.top, 72)
                .padding(.bottom, 40)

                if session.usesSupabase {
                    VStack(spacing: 12) {
                        providers
                        divider.padding(.vertical, 10)
                        emailCode
                    }
                } else {
                    notConfigured
                }

                if let problem {
                    Text(problem).font(.oaSM).foregroundStyle(OA.warn).padding(.top, 16)
                }
            }
            .padding(.horizontal, OA.gutter)
            .padding(.bottom, 32)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(OABackdrop())
        .disabled(working)
        .overlay { if working { ProgressView().tint(OA.muted) } }
    }

    private var providers: some View {
        VStack(spacing: 12) {
            SignInWithAppleButton(.continue) { request in
                appleNonce = Nonce.random()
                request.requestedScopes = [.fullName, .email]
                request.nonce = Nonce.sha256(appleNonce)
            } onCompletion: { result in
                switch result {
                case .success(let authorization):
                    guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
                          let token = credential.identityToken.flatMap({ String(data: $0, encoding: .utf8) })
                    else {
                        problem = "Apple didn't return a sign-in token. Try again."
                        return
                    }
                    attempt { try await session.signInWithApple(idToken: token, nonce: appleNonce) }
                case .failure(let error):
                    // Closing the sheet isn't an error worth showing.
                    if (error as? ASAuthorizationError)?.code != .canceled { problem = error.localizedDescription }
                }
            }
            .signInWithAppleButtonStyle(.white)
            .frame(height: OA.controlHeight)
            .clipShape(Capsule())

            Button("Continue with Google") {
                attempt { try await session.signInWithGoogle() }
            }
            .buttonStyle(.oaSecondary)
        }
    }

    private var divider: some View {
        HStack(spacing: 12) {
            Rectangle().frame(height: 1).foregroundStyle(OA.rule)
            Text("or").font(.oaXS).foregroundStyle(OA.quiet)
            Rectangle().frame(height: 1).foregroundStyle(OA.rule)
        }
    }

    private var emailCode: some View {
        VStack(alignment: .leading, spacing: 12) {
            TextField("Email", text: $email)
                .textContentType(.emailAddress)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .textFieldStyle(.oa)
                .disabled(codeSent)
                .opacity(codeSent ? 0.6 : 1)

            if codeSent {
                Text("We sent a 6-digit code to \(email.trimmed).")
                    .font(.oaSM)
                    .foregroundStyle(OA.muted)
                    .padding(.top, 4)
                TextField("6-digit code", text: $code)
                    .textContentType(.oneTimeCode)
                    .keyboardType(.numberPad)
                    .font(.system(size: 22, weight: .medium, design: .monospaced))
                    .textFieldStyle(.oa)
                Button("Sign in") {
                    attempt { try await session.verify(code: code.trimmed, for: email.trimmed) }
                }
                .buttonStyle(.oaPrimary)
                .disabled(code.trimmed.count < 6)
                Button("Use a different email") {
                    codeSent = false
                    code = ""
                }
                .buttonStyle(.oaLink)
                .frame(maxWidth: .infinity)
            } else {
                Button("Email me a code") {
                    attempt {
                        try await session.sendCode(to: email.trimmed)
                        codeSent = true
                    }
                }
                .buttonStyle(.oaPrimary)
                .disabled(!email.trimmed.contains("@"))
            }
        }
    }

    @ViewBuilder
    private var notConfigured: some View {
        if let persona = session.config.devUser {
            VStack(alignment: .leading, spacing: 14) {
                Button("Continue as test persona “\(persona)”") {
                    attempt { await session.signInAsTestPersona() }
                }
                .buttonStyle(.oaPrimary)
                Text("Test persona: a seeded account for trying this out, in Debug builds against a local backend. Real sign-in isn't set up in this build (no Supabase project in Config/Local.xcconfig).")
                    .font(.oaXS)
                    .foregroundStyle(OA.quiet)
            }
        } else {
            Text("Sign-in isn't set up in this build.").font(.oaSM).foregroundStyle(OA.muted)
        }
    }

    private func attempt(_ work: @escaping () async throws -> Void) {
        problem = nil
        working = true
        Task {
            defer { working = false }
            do {
                try await work()
            } catch {
                problem = (error as? APIError)?.message ?? error.localizedDescription
            }
        }
    }
}

private extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}

/// Sign in with Apple needs a one-time value: its hash goes to Apple, the value itself to Supabase,
/// which checks they match so a captured token can't be replayed.
enum Nonce {
    static func random(length: Int = 32) -> String {
        let characters = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVXYZabcdefghijklmnopqrstuvwxyz-._")
        var generator = SystemRandomNumberGenerator()
        return String((0..<length).map { _ in characters.randomElement(using: &generator)! })
    }

    static func sha256(_ input: String) -> String {
        SHA256.hash(data: Data(input.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}
