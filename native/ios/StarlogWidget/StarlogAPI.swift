// StarlogAPI: the widget's read-only PostgREST client. Config comes
// from the app-group defaults the app publishes at setup/foreground
// (StarlogNative.setSharedConfig). The widget never reads entry bodies:
// today's-entry existence and upcoming reminder titles only, per the
// widget content rules (habit + events, never responses).
import Foundation

struct WidgetConfig {
  let url: String
  let anonKey: String
  let timezone: TimeZone

  static func load() -> WidgetConfig? {
    let defaults = UserDefaults(suiteName: "group.com.cixzhang.starlog")
    guard let url = defaults?.string(forKey: "supabaseURL"),
      let anonKey = defaults?.string(forKey: "supabaseAnonKey"),
      !url.isEmpty, !anonKey.isEmpty
    else { return nil }
    let tzName = defaults?.string(forKey: "timezone") ?? ""
    return WidgetConfig(
      url: url, anonKey: anonKey,
      timezone: TimeZone(identifier: tzName) ?? .current)
  }
}

struct WidgetEvent: Identifiable {
  let id: String
  let title: String
  let when: String
}

struct WidgetData {
  var configured: Bool
  /// False when this extension lacks the app-group entitlement —
  /// distinguishes "app never published" from "signing stripped it".
  var containerAccessible: Bool = true
  var enteredToday: Bool
  var events: [WidgetEvent]
  var weekday: String

  static func placeholder(entered: Bool) -> WidgetData {
    WidgetData(
      configured: true,
      enteredToday: entered,
      events: [
        WidgetEvent(id: "1", title: "Christmas in LA", when: "today"),
        WidgetEvent(id: "2", title: "Dumplings with PK", when: "Feb 6"),
      ],
      weekday: "Wednesday")
  }

  static func unconfigured(containerAccessible: Bool) -> WidgetData {
    WidgetData(
      configured: false, containerAccessible: containerAccessible,
      enteredToday: false, events: [], weekday: "")
  }
}

enum StarlogAPI {
  private static func get(
    _ config: WidgetConfig, _ path: String
  ) async -> [[String: Any]]? {
    guard let url = URL(string: "\(config.url)/rest/v1/\(path)") else {
      return nil
    }
    var request = URLRequest(url: url)
    request.setValue(config.anonKey, forHTTPHeaderField: "apikey")
    request.setValue("Bearer \(config.anonKey)", forHTTPHeaderField: "Authorization")
    request.timeoutInterval = 10
    guard let (data, response) = try? await URLSession.shared.data(for: request),
      (response as? HTTPURLResponse)?.statusCode == 200,
      let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]]
    else { return nil }
    return rows
  }

  private static func tenantId(_ config: WidgetConfig) async -> String? {
    let defaults = UserDefaults(suiteName: "group.com.cixzhang.starlog")
    if let cached = defaults?.string(forKey: "tenantId"), !cached.isEmpty {
      return cached
    }
    guard let rows = await get(config, "tenants?slug=eq.personal&select=id"),
      let id = rows.first?["id"] as? String
    else { return nil }
    defaults?.set(id, forKey: "tenantId")
    return id
  }

  static func fetch(now: Date) async -> WidgetData {
    guard let config = WidgetConfig.load() else {
      return .unconfigured(
        containerAccessible: FileManager.default.containerURL(
          forSecurityApplicationGroupIdentifier: "group.com.cixzhang.starlog")
          != nil)
    }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = config.timezone

    let weekdayFormatter = DateFormatter()
    weekdayFormatter.timeZone = config.timezone
    weekdayFormatter.dateFormat = "EEEE"
    let weekday = weekdayFormatter.string(from: now)

    let dayFormatter = DateFormatter()
    dayFormatter.timeZone = config.timezone
    dayFormatter.dateFormat = "yyyy-MM-dd"
    let today = dayFormatter.string(from: now)

    guard let tenantId = await tenantId(config) else {
      return WidgetData(
        configured: true, enteredToday: false, events: [], weekday: weekday)
    }

    async let entryRows = get(
      config,
      "entries?tenant_id=eq.\(tenantId)&entry_date=eq.\(today)&select=id&limit=1")
    let iso = ISO8601DateFormatter()
    iso.formatOptions = [.withInternetDateTime]
    let nowISO = iso.string(from: now)
    async let reminderRows = get(
      config,
      "reminders?tenant_id=eq.\(tenantId)&status=eq.open"
        + "&or=(end_at.gte.\(nowISO),remind_at.gte.\(nowISO))"
        + "&order=remind_at.asc&limit=3&select=id,title,remind_at,end_at")

    let entered = await entryRows?.isEmpty == false
    let rows = await reminderRows ?? []
    let events = rows.compactMap { row -> WidgetEvent? in
      guard let id = row["id"] as? String,
        let title = row["title"] as? String,
        let remindAt = row["remind_at"] as? String,
        let date = parseTimestamp(remindAt)
      else { return nil }
      return WidgetEvent(
        id: id, title: title,
        when: whenLabel(date, now: now, calendar: calendar, timezone: config.timezone))
    }
    return WidgetData(
      configured: true, enteredToday: entered, events: events, weekday: weekday)
  }

  private static func parseTimestamp(_ value: String) -> Date? {
    let withFraction = ISO8601DateFormatter()
    withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = withFraction.date(from: value) { return date }
    let plain = ISO8601DateFormatter()
    plain.formatOptions = [.withInternetDateTime]
    return plain.date(from: value)
  }

  private static func whenLabel(
    _ date: Date, now: Date, calendar: Calendar, timezone: TimeZone
  ) -> String {
    if calendar.isDate(date, inSameDayAs: now) { return "today" }
    if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now),
      calendar.isDate(date, inSameDayAs: tomorrow)
    {
      return "tomorrow"
    }
    // Spans already started read as today.
    if date < now { return "today" }
    let formatter = DateFormatter()
    formatter.timeZone = timezone
    formatter.dateFormat = "MMM d"
    return formatter.string(from: date)
  }
}
