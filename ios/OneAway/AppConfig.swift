import Foundation

/// What this build was configured with (Config/App.xcconfig → Info.plist). Only public values:
/// the API address and Supabase's URL and anon key. No server key ever ships in the app.
struct AppConfig: Equatable {
    let apiBaseURL: URL
    let supabaseURL: URL?
    let supabaseAnonKey: String
    /// A seeded test persona for DEBUG builds without Supabase. Always nil in Release.
    let devUser: String?
    /// "Stripe test mode" next to amounts (TEST_MODE_LABELS). Off only for the stage demo, where everyone on screen
    /// is us; the server's own wording follows the backend's switch of the same name.
    var testModeLabels = true

    var hasSupabase: Bool { supabaseURL != nil && !supabaseAnonKey.isEmpty }

    static func load(from bundle: Bundle = .main) -> AppConfig {
        func value(_ key: String) -> String {
            (bundle.object(forInfoDictionaryKey: key) as? String ?? "").trimmingCharacters(in: .whitespaces)
        }
        #if DEBUG
        let devUser = value("OneAwayDevUser").isEmpty ? nil : value("OneAwayDevUser")
        #else
        let devUser: String? = nil
        #endif
        return AppConfig(
            apiBaseURL: URL(string: value("OneAwayAPIBaseURL")) ?? URL(string: "http://localhost:8000")!,
            supabaseURL: URL(string: value("OneAwaySupabaseURL")).flatMap { $0.host == nil ? nil : $0 },
            supabaseAnonKey: value("OneAwaySupabaseAnonKey"),
            devUser: devUser,
            testModeLabels: !["off", "false", "0", "no"].contains(value("OneAwayTestModeLabels").lowercased())
        )
    }
}
