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
            VStack(spacing: 24) {
                VStack(spacing: 8) {
                    Text("OneAway").font(.largeTitle.bold())
                    Text("You're closer than you think.").foregroundStyle(.secondary)
                }
                .padding(.top, 48)

                if session.usesSupabase {
                    providers
                    divider
                    emailCode
                } else {
                    notConfigured
                }

                if let problem {
                    Text(problem).font(.callout).foregroundStyle(.red).multilineTextAlignment(.center)
                }
            }
            .padding(24)
        }
        .disabled(working)
        .overlay { if working { ProgressView() } }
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
            .signInWithAppleButtonStyle(.black)
            .frame(height: 50)

            Button {
                attempt { try await session.signInWithGoogle() }
            } label: {
                Text("Continue with Google").frame(maxWidth: .infinity, minHeight: 34)
            }
            .buttonStyle(.bordered)
        }
    }

    private var divider: some View {
        HStack {
            Rectangle().frame(height: 1).foregroundStyle(.quaternary)
            Text("or").font(.footnote).foregroundStyle(.secondary)
            Rectangle().frame(height: 1).foregroundStyle(.quaternary)
        }
    }

    private var emailCode: some View {
        VStack(spacing: 12) {
            TextField("Email", text: $email)
                .textContentType(.emailAddress)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .textFieldStyle(.roundedBorder)
                .disabled(codeSent)

            if codeSent {
                TextField("6-digit code", text: $code)
                    .textContentType(.oneTimeCode)
                    .keyboardType(.numberPad)
                    .textFieldStyle(.roundedBorder)
                Button("Sign in") {
                    attempt { try await session.verify(code: code.trimmed, for: email.trimmed) }
                }
                .buttonStyle(.borderedProminent)
                .disabled(code.trimmed.count < 6)
                Button("Use a different email") {
                    codeSent = false
                    code = ""
                }
                .font(.footnote)
            } else {
                Button("Email me a code") {
                    attempt {
                        try await session.sendCode(to: email.trimmed)
                        codeSent = true
                    }
                }
                .buttonStyle(.borderedProminent)
                .disabled(!email.trimmed.contains("@"))
            }
        }
    }

    @ViewBuilder
    private var notConfigured: some View {
        if let persona = session.config.devUser {
            VStack(spacing: 12) {
                Text("Sign-in isn't set up in this build (no Supabase project in Config/Local.xcconfig).")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                Button("Continue as test persona “\(persona)”") {
                    attempt { await session.signInAsTestPersona() }
                }
                .buttonStyle(.borderedProminent)
                Text("Debug builds only. Works only against a local backend with seeded test data.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
        } else {
            Text("Sign-in isn't set up in this build.").foregroundStyle(.secondary)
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
