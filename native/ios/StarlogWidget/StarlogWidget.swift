// Starlog planet widget: rotating planet = today's entry made or not,
// upcoming events below. Visual contract is the approved mock
// (widget-planet-anim.html): dark ink gradient, weekday label, planet
// upper-middle, centered state label, coral-dot events. Content rules:
// habit + upcoming events, never entry responses.
import SwiftUI
import WidgetKit

struct PlanetEntry: TimelineEntry {
  let date: Date
  let data: WidgetData

  var lit: Double { data.enteredToday ? 1 : 0 }

  /// Two rotations per day; 20-minute entries advance ~10 degrees,
  /// and WidgetKit interpolates phase between entries.
  var phase: Double {
    let seconds = date.timeIntervalSince1970.truncatingRemainder(dividingBy: 86_400)
    return seconds / 86_400 * .pi * 4
  }
}

struct PlanetProvider: TimelineProvider {
  func placeholder(in context: Context) -> PlanetEntry {
    PlanetEntry(date: Date(), data: .placeholder(entered: true))
  }

  func getSnapshot(
    in context: Context, completion: @escaping (PlanetEntry) -> Void
  ) {
    if context.isPreview {
      completion(PlanetEntry(date: Date(), data: .placeholder(entered: true)))
      return
    }
    Task {
      let data = await StarlogAPI.fetch(now: Date())
      completion(PlanetEntry(date: Date(), data: data))
    }
  }

  func getTimeline(
    in context: Context, completion: @escaping (Timeline<PlanetEntry>) -> Void
  ) {
    Task {
      let now = Date()
      let data = await StarlogAPI.fetch(now: now)
      // Entries every 20 minutes for 6 hours: rotation advances,
      // data refreshes at .atEnd (plus app-driven reloads on save /
      // foreground, which animate the lit transition immediately).
      let entries = (0..<18).map { step in
        PlanetEntry(
          date: now.addingTimeInterval(Double(step) * 20 * 60), data: data)
      }
      completion(Timeline(entries: entries, policy: .atEnd))
    }
  }
}

private let inkTop = Color(red: 30 / 255, green: 40 / 255, blue: 34 / 255)
private let inkBottom = Color(red: 20 / 255, green: 26 / 255, blue: 23 / 255)
private let cream = Color(red: 236 / 255, green: 233 / 255, blue: 221 / 255)
private let muted = Color(red: 194 / 255, green: 202 / 255, blue: 189 / 255)
private let coral = Color(red: 241 / 255, green: 110 / 255, blue: 86 / 255)

struct PlanetWidgetView: View {
  @Environment(\.widgetFamily) private var family
  let entry: PlanetEntry

  var body: some View {
    Group {
      switch family {
      case .accessoryCircular:
        PlanetView(lit: entry.lit, phase: entry.phase, showStars: false)
      case .accessoryRectangular:
        rectangular
      case .systemSmall:
        system(events: 0)
      case .systemMedium:
        system(events: 2)
      default:
        system(events: 3)
      }
    }
    .widgetURL(URL(string: "starlog://today"))
    .containerBackground(for: .widget) {
      LinearGradient(
        colors: [inkTop, inkBottom],
        startPoint: UnitPoint(x: 0.15, y: 0),
        endPoint: UnitPoint(x: 0.7, y: 1))
    }
  }

  private var stateLabel: String {
    if !entry.data.configured { return "Open Starlog to set up" }
    return entry.data.enteredToday ? "Logged today" : "No entry yet"
  }

  // Mock proportions (planet ~55% of width at large) assume the mock's
  // tall aspect; real families are squarer, so the planet canvas flexes
  // to the height left by label/events and scales its drawing to fit —
  // same drawing, largest size the family allows.
  private func system(events maxEvents: Int) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      if family == .systemLarge {
        Text(entry.data.weekday.uppercased())
          .font(.system(size: 13, weight: .semibold))
          .kerning(13 * 0.14)
          .foregroundStyle(muted)
      }
      PlanetView(lit: entry.lit, phase: entry.phase)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .animation(.easeInOut(duration: 1.4), value: entry.lit)
      Text(stateLabel)
        .font(.system(size: family == .systemSmall ? 17 : 24, weight: .semibold))
        .foregroundStyle(cream)
        .frame(maxWidth: .infinity)
        .padding(.top, 2)
        .padding(.bottom, maxEvents > 0 ? 14 : 0)
      ForEach(entry.data.events.prefix(maxEvents)) { event in
        HStack(spacing: 10) {
          Circle().fill(coral).frame(width: 8, height: 8)
          Text("\(event.title) · \(event.when)")
            .font(.system(size: 16))
            .foregroundStyle(muted)
            .lineLimit(1)
        }
        .padding(.bottom, 9)
      }
    }
    .padding(.horizontal, family == .systemSmall ? 16 : 30)
    .padding(.vertical, family == .systemSmall ? 14 : 26)
  }

  private var rectangular: some View {
    HStack(spacing: 10) {
      PlanetView(lit: entry.lit, phase: entry.phase, showStars: false)
        .frame(width: 52, height: 46)
      VStack(alignment: .leading, spacing: 2) {
        Text(stateLabel)
          .font(.system(size: 15, weight: .semibold))
          .lineLimit(1)
        if let next = entry.data.events.first {
          Text("\(next.title) · \(next.when)")
            .font(.system(size: 13))
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
      }
      Spacer(minLength: 0)
    }
  }
}

struct StarlogPlanetWidget: Widget {
  let kind = "StarlogPlanetWidget"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: PlanetProvider()) { entry in
      PlanetWidgetView(entry: entry)
    }
    .configurationDisplayName("Starlog Planet")
    .description("Today's entry as a rotating planet, with upcoming events.")
    .supportedFamilies([
      .systemSmall, .systemMedium, .systemLarge,
      .accessoryCircular, .accessoryRectangular,
    ])
  }
}

@main
struct StarlogWidgetBundle: WidgetBundle {
  var body: some Widget {
    StarlogPlanetWidget()
  }
}
