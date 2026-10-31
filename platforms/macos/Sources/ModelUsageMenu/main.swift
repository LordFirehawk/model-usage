import ModelUsageMenuCore

@main
enum ModelUsageMenuMain {
    static func main() {
        MainActor.assumeIsolated {
            startModelUsageMenu()
        }
    }
}
