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
        PlanetView(lit: entry.lit, phase: entry.phase, showStars: false, fill: true)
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
    if !entry.data.configured { return "Open Starlog" }
    return entry.data.enteredToday ? "Logged today" : "No entry yet"
  }

  /// Second line only when unconfigured, so setup is never a
  /// truncated dead end — and says which side is broken.
  private var stateSubline: String? {
    guard !entry.data.configured else { return nil }
    return entry.data.containerAccessible
      ? "to set up the widget"
      : "widget can't reach its app group"
  }

  private func label(size: CGFloat, alignment: Alignment = .center) -> some View {
    VStack(alignment: alignment == .center ? .center : .leading, spacing: 1) {
      Text(stateLabel)
        .font(.system(size: size, weight: .semibold))
        .foregroundStyle(cream)
        .lineLimit(1)
        .minimumScaleFactor(0.75)
      if let sub = stateSubline {
        Text(sub)
          .font(.system(size: max(size - 4, 11)))
          .foregroundStyle(muted)
          .lineLimit(1)
          .minimumScaleFactor(0.75)
      }
    }
    .frame(maxWidth: .infinity, alignment: alignment)
  }

  private func eventRows(_ maxEvents: Int) -> some View {
    ForEach(entry.data.events.prefix(maxEvents)) { event in
      HStack(spacing: 10) {
        Circle().fill(coral).frame(width: 8, height: 8)
        Text("\(event.title) · \(event.when)")
          .font(.system(size: 16))
          .foregroundStyle(muted)
          .lineLimit(1)
          .minimumScaleFactor(0.8)
      }
      .padding(.bottom, 9)
    }
  }

  // Explicit GeometryReader sizing throughout: a flexing Canvas in a
  // VStack collapsed to a thumbnail in systemSmall on device. Planet
  // proportions follow the approved mock (dominant disc, label below,
  // coral-dot events); small/medium use PlanetView's tight framing.
  private func system(events maxEvents: Int) -> some View {
    GeometryReader { geo in
      switch family {
      case .systemSmall:
        // Planet ~2/3 of the widget, label over the starfield below.
        let side = min(geo.size.width, geo.size.height) * 0.94
        ZStack(alignment: .bottom) {
          PlanetView(lit: entry.lit, phase: entry.phase, fill: true)
            .frame(width: side, height: side)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .offset(y: -side * 0.04)
            .animation(.easeInOut(duration: 1.4), value: entry.lit)
          label(size: 16)
            .padding(.horizontal, 10)
            .padding(.bottom, 10)
        }
      case .systemMedium:
        let side = geo.size.height - 16
        HStack(spacing: 14) {
          PlanetView(lit: entry.lit, phase: entry.phase, fill: true)
            .frame(width: side, height: side)
            .animation(.easeInOut(duration: 1.4), value: entry.lit)
          VStack(alignment: .leading, spacing: 0) {
            label(size: 20, alignment: .leading)
              .padding(.bottom, 10)
            eventRows(maxEvents)
            Spacer(minLength: 0)
          }
          Spacer(minLength: 0)
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 8)
      default:
        // Large: the mock layout verbatim.
        let canvasH = min(
          geo.size.height * 0.56, (geo.size.width - 60) * 640 / 720)
        VStack(alignment: .leading, spacing: 0) {
          Text(entry.data.weekday.uppercased())
            .font(.system(size: 13, weight: .semibold))
            .kerning(13 * 0.14)
            .foregroundStyle(muted)
          PlanetView(lit: entry.lit, phase: entry.phase)
            .frame(maxWidth: .infinity)
            .frame(height: canvasH)
            .animation(.easeInOut(duration: 1.4), value: entry.lit)
          label(size: 24)
            .padding(.top, 2)
            .padding(.bottom, 14)
          eventRows(maxEvents)
          Spacer(minLength: 0)
        }
        .padding(.horizontal, 30)
        .padding(.vertical, 26)
      }
    }
  }

  private var rectangular: some View {
    HStack(spacing: 10) {
      PlanetView(lit: entry.lit, phase: entry.phase, showStars: false, fill: true)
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
