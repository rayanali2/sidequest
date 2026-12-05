import Foundation
import Observation
import OneAwayKit
import Supabase

/// Who is signed in, and the API client that carries their token.
///
/// Sign-in goes through Supabase Auth (the SDK keeps the session in the Keychain and refreshes it);
/// Django verifies the access token on every call. If a call is refused even after a refresh, the
/// person is signed out and sees the sign-in screen, never a half-working app.
@MainActor
@Observable
final class SessionStore {
    enum State: Equatable {
        case loading
        case signedOut
        case signedIn(Me)
        /// Signed in, but the server couldn't be reached (e.g. no network at launch). Offer a retry.
        case unreachable(String)
    }

    private(set) var state: State = .loading
    /// A link (friend invite, check-in) that opened the app before sign-in; picked up afterwards.
    var pendingLink: URL?

    let config: AppConfig
    private let credentials: AppCredentials
    private let supabase: SupabaseClient?

    init(config: AppConfig = .load()) {
        self.config = config
        var asTestPersona = false
        #if DEBUG
        // `--test-persona` (UI tests, screenshots) runs this launch as the test persona even when a
        // Supabase project is configured. Otherwise the UI tests skip themselves on any machine that has
        // real sign-in set up. Debug builds only; the backend accepts the persona only in its debug mode.
        asTestPersona = ProcessInfo.processInfo.arguments.contains("--test-persona") && config.devUser != nil
        #endif
        if let url = config.supabaseURL, config.hasSupabase, !asTestPersona {
            supabase = SupabaseClient(supabaseURL: url, supabaseKey: config.supabaseAnonKey)
        } else {
            supabase = nil
        }
        credentials = AppCredentials(supabase: supabase)
    }

    var api: APIClient { APIClient(baseURL: config.apiBaseURL, credentials: credentials) }
    var usesSupabase: Bool { supabase != nil }

    /// At launch and on Retry: if a session is stored, go straight in.
    func start() async {
        state = .loading
        #if DEBUG
        // For simulator checks and screenshots: `--open <link>` behaves as if that link opened the app,
        // and `--test-persona` signs straight in as the test persona.
        let arguments = ProcessInfo.processInfo.arguments
        if let flag = arguments.firstIndex(of: "--open"), arguments.indices.contains(flag + 1),
           let link = URL(string: arguments[flag + 1]) {
            open(link)
        }
        if arguments.contains("--test-persona"), supabase == nil, config.devUser != nil {
            await signInAsTestPersona()
            return
        }
        #endif
        guard await credentials.current() != nil else {
            state = .signedOut
            return
        }
        await loadMe()
    }

    /// Coming back to the foreground: the SDK refreshes an expired token before the next call needs it.
    func foregrounded() async {
        guard case .signedIn = state else { return }
        _ = await credentials.current()
    }

    // MARK: Signing in

    func sendCode(to email: String) async throws {
        try await requireSupabase().auth.signInWithOTP(email: email)
    }

    func verify(code: String, for email: String) async throws {
        try await requireSupabase().auth.verifyOTP(email: email, token: code, type: .email)
        await loadMe()
    }

    func signInWithApple(idToken: String, nonce: String) async throws {
        try await requireSupabase().auth.signInWithIdToken(
            credentials: OpenIDConnectCredentials(provider: .apple, idToken: idToken, nonce: nonce)
        )
        await loadMe()
    }

    func signInWithGoogle() async throws {
        try await requireSupabase().auth.signInWithOAuth(provider: .google, redirectTo: SessionStore.callbackURL)
        await loadMe()
    }

    /// DEBUG builds without Supabase only: a seeded test persona, accepted only by a DEBUG backend.
    func signInAsTestPersona() async {
        guard let username = config.devUser, supabase == nil else { return }
        credentials.setDevUser(username)
        await loadMe()
    }

    func signOut() async {
        try? await supabase?.auth.signOut()
        credentials.setDevUser(nil)
        state = .signedOut
    }

    /// Call with any error a screen got from the API: an expired, unrefreshable session signs out.
    func note(_ error: Error) {
        guard let error = error as? APIError, error.code == .unauthenticated else { return }
        Task { await signOut() }
    }

    /// Sign-in callbacks come back through the app's URL scheme; anything else waits for sign-in.
    func open(_ url: URL) {
        if url.host == SessionStore.callbackURL.host {
            supabase?.auth.handle(url)
        } else {
            pendingLink = url
        }
    }

    static let callbackURL = URL(string: "oneaway://auth-callback")!

    private func requireSupabase() throws -> SupabaseClient {
        guard let supabase else {
            throw APIError(status: 0, code: .unknown, message: "Sign-in isn't set up in this build.")
        }
        return supabase
    }

    private func loadMe() async {
        do {
            state = .signedIn(try await api.me())
        } catch let error as APIError where error.code == .unauthenticated {
            await signOut()
        } catch {
            state = .unreachable((error as? APIError)?.message ?? "Couldn't reach OneAway. Try again.")
        }
    }
}

/// Hands the API client its credential: the Supabase access token (refreshed by the SDK when it has
/// expired), or in DEBUG the test persona.
final class AppCredentials: CredentialProvider, @unchecked Sendable {
    private let supabase: SupabaseClient?
    private let lock = NSLock()
    private var devUser: String?

    init(supabase: SupabaseClient?) {
        self.supabase = supabase
    }

    func setDevUser(_ username: String?) {
        lock.withLock { devUser = username }
    }

    func current() async -> Credential? {
        if let devUser = lock.withLock({ devUser }) { return .devUser(devUser) }
        guard let supabase, let session = try? await supabase.auth.session else { return nil }
        return .bearer(session.accessToken)
    }

    func refreshed() async -> Credential? {
        guard let supabase, let session = try? await supabase.auth.refreshSession() else { return nil }
        return .bearer(session.accessToken)
    }
}
