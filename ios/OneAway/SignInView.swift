import OneAwayKit
import SwiftUI

/// Sign in, or create an account, with an email and a password. No email to confirm: the account
/// works as soon as it's made.
struct SignInView: View {
    @Environment(SessionStore.self) private var session

    @State private var email = ""
    @State private var password = ""
    @State private var creating = false
    @State private var working = false
    @State private var problem: String?

    /// Supabase's default minimum.
    private static let minimumPassword = 6

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Wordmark().padding(.top, 8)

                VStack(alignment: .leading, spacing: 14) {
                    Text("You’re closer \(Text("than you think.").foregroundStyle(OA.accent))")
                        .oaHeadline(43, lineHeight: 1.02, tracking: -0.024)
                        .foregroundStyle(OA.foreground)
                }
                .padding(.top, 72)
                .padding(.bottom, 40)

                if session.usesSupabase {
                    emailPassword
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
    }

    private var emailPassword: some View {
        VStack(alignment: .leading, spacing: 12) {
            TextField("Email", text: $email)
                .textContentType(.emailAddress)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .textFieldStyle(.oa)

            SecureField(creating ? "Password, at least \(Self.minimumPassword) characters" : "Password", text: $password)
                .textContentType(creating ? .newPassword : .password)
                .accessibilityIdentifier("Password")
                .textFieldStyle(.oa)

            Button(working ? (creating ? "Creating account" : "Signing in") : (creating ? "Create account" : "Sign in")) {
                let email = email.trimmed, password = password, creating = creating
                attempt {
                    if creating {
                        try await session.signUp(email: email, password: password)
                    } else {
                        try await session.signIn(email: email, password: password)
                    }
                }
            }
            .buttonStyle(.oaPrimary)
            .disabled(!email.trimmed.contains("@") || password.count < (creating ? Self.minimumPassword : 1))
            .padding(.top, 4)

            Button(creating ? "Have an account? Sign in" : "New here? Create an account") {
                creating.toggle()
                problem = nil
            }
            .buttonStyle(.oaLink)
            .frame(maxWidth: .infinity)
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
            }
        } else {
            Text("Sign-in isn't set up here.").font(.oaSM).foregroundStyle(OA.muted)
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
