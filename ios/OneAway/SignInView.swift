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
                        .oaDisplay(46, relativeTo: .largeTitle)
                        .foregroundStyle(OA.foreground)
                    Text("One ask, routed through a friend to the person who can help.")
                        .font(.oaLG)
                        .foregroundStyle(OA.muted)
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
        .overlay { if working { ProgressView().tint(OA.muted) } }
    }

    private var emailPassword: some View {
        VStack(alignment: .leading, spacing: 12) {
            TextField("Email", text: $email)
                .textContentType(.emailAddress)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .textFieldStyle(.oa)

            SecureField("Password", text: $password)
                .textContentType(creating ? .newPassword : .password)
                .textFieldStyle(.oa)

            if creating {
                Text("At least \(Self.minimumPassword) characters.")
                    .font(.oaXS)
                    .foregroundStyle(OA.quiet)
            }

            Button(creating ? "Create account" : "Sign in") {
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
