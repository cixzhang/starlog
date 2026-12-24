// PlanetView: faithful port of the approved animation mock
// (starlog-mocks/widget-planet-anim.html, Cindy's visual contract:
// "make sure it looks exactly like this"). Same seeded starfield and
// surface features, same gradients, terminator, rim light, orbit and
// moon. Mock canvas is 720x640 with planet radius 196 centered at
// (360, 314); everything here scales from that.
//
// `lit` (0 = no entry today, 1 = logged) and `phase` (rotation) are
// Animatable so WidgetKit interpolates them on timeline-entry change:
// the terminator retreats and the planet rotates between frames.
import SwiftUI

private struct Feature {
  let lon: Double
  let lat: Double
  let rad: Double
  let tone: Double
}

private struct Star {
  let x: Double
  let y: Double
  let r: Double
  let a: Double
}

/// The mock's LCG (seed 42): 46 features, then 70 stars, same sequence.
private enum MockField {
  static let features: [Feature] = {
    var seed: Int64 = 42
    func rnd() -> Double {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
      return Double(seed) / 2_147_483_648
    }
    return (0..<46).map { _ in
      Feature(
        lon: rnd() * .pi * 2,
        lat: (rnd() - 0.5) * 1.9,
        rad: 14 + rnd() * 44,
        tone: rnd())
    }
  }()

  static let stars: [Star] = {
    var seed: Int64 = 42
    func rnd() -> Double {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
      return Double(seed) / 2_147_483_648
    }
    // Consume the feature draws first, as the mock does.
    for _ in 0..<(46 * 4) { _ = rnd() }
    return (0..<70).map { _ in
      Star(x: rnd() * 720, y: rnd() * 640, r: rnd() * 1.6 + 0.4, a: rnd() * 0.5 + 0.15)
    }
  }()
}

private func rgb(_ r: Double, _ g: Double, _ b: Double, _ a: Double = 1) -> Color {
  Color(red: r / 255, green: g / 255, blue: b / 255, opacity: a)
}

private func mix(
  _ c1: (Double, Double, Double), _ c2: (Double, Double, Double), _ t: Double
) -> Color {
  rgb(
    c1.0 + (c2.0 - c1.0) * t,
    c1.1 + (c2.1 - c1.1) * t,
    c1.2 + (c2.2 - c1.2) * t)
}

struct PlanetView: View, Animatable {
  /// 0 = dark eclipse (no entry), 1 = lit coral (logged today).
  var lit: Double
  /// Rotation phase in radians.
  var phase: Double
  var showStars: Bool = true
  /// Tight framing for small/medium/accessory: scale so the orbit
  /// nearly fills the canvas (planet ~70% of canvas) instead of the
  /// mock's tall-canvas framing (planet 55% of width), which reads
  /// tiny in a square widget. Large keeps the mock framing exactly.
  var fill: Bool = false

  var animatableData: AnimatablePair<Double, Double> {
    get { AnimatablePair(lit, phase) }
    set {
      lit = newValue.first
      phase = newValue.second
    }
  }

  var body: some View {
    Canvas { ctx, size in
      // Mock coordinate space: 720x640, planet R=196 at (360, 314).
      let s =
        fill
        ? min(size.width, size.height) / 545
        : min(size.width / 720, size.height / 640)
      let cx = size.width / 2
      let cy = size.height / 2 - 6 * s
      let r = 196 * s
      func pt(_ x: Double, _ y: Double) -> CGPoint {
        CGPoint(x: cx + (x - 360) * s, y: cy + (y - 314) * s)
      }

      if showStars {
        for star in MockField.stars {
          let p = pt(star.x, star.y)
          let rr = max(star.r * s, 0.6)
          ctx.fill(
            Path(ellipseIn: CGRect(x: p.x - rr, y: p.y - rr, width: rr * 2, height: rr * 2)),
            with: .color(rgb(236, 233, 221, star.a)))
        }
      }

      // Orbit ring.
      let orbitR = r + 52 * s
      ctx.stroke(
        Path(
          ellipseIn: CGRect(
            x: cx - orbitR, y: cy - orbitR * 0.94,
            width: orbitR * 2, height: orbitR * 0.94 * 2)),
        with: .color(rgb(194, 202, 189, 0.28)),
        lineWidth: max(2 * s, 0.75))

      // Planet base: radial light from upper-left, slate -> coral.
      let disc = Path(ellipseIn: CGRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2))
      ctx.fill(
        disc,
        with: .radialGradient(
          Gradient(stops: [
            .init(color: mix((74, 88, 80), (248, 150, 124), lit), location: 0),
            .init(color: mix((46, 58, 52), (241, 110, 86), lit), location: 0.55),
            .init(color: mix((24, 32, 28), (196, 74, 54), lit), location: 1),
          ]),
          center: CGPoint(x: cx - r * 0.45, y: cy - r * 0.5),
          startRadius: r * 0.1,
          endRadius: r * 1.25))

      // Surface features + terminator, clipped to the disc.
      var clipped = ctx
      clipped.clip(to: disc)
      for f in MockField.features {
        let l = f.lon + phase
        let x = cx + sin(l) * cos(f.lat) * r
        let y = cy + sin(f.lat) * r * 0.92
        let facing = cos(l) * cos(f.lat)
        if facing <= -0.15 { continue }
        let squash = max(0.12, abs(cos(l)))
        let alpha = (0.10 + f.tone * 0.16) * (0.35 + lit * 0.65) * min(1, facing + 0.4)
        let color = f.tone > 0.5 ? rgb(255, 217, 201, alpha) : rgb(122, 45, 30, alpha)
        let w = f.rad * squash * s
        let h = f.rad * 0.72 * s
        clipped.fill(
          Path(ellipseIn: CGRect(x: x - w, y: y - h, width: w * 2, height: h * 2)),
          with: .color(color))
      }

      // Terminator shadow: covers most of the disc before entry,
      // retreats fully when lit.
      let shadowX = cx + (0.30 + (2.05 - 0.30) * lit) * r
      clipped.fill(
        Path(CGRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2)),
        with: .radialGradient(
          Gradient(stops: [
            .init(color: rgb(10, 14, 12, 0.96), location: 0),
            .init(color: rgb(10, 14, 12, 0.88), location: 0.72),
            .init(color: rgb(10, 14, 12, 0), location: 1),
          ]),
          center: CGPoint(x: shadowX, y: cy),
          startRadius: r * 0.1,
          endRadius: r * 0.95))

      // Rim light, upper-left arc (mock: 0.65π to 1.55π, y down).
      var rim = Path()
      rim.addArc(
        center: CGPoint(x: cx, y: cy), radius: r - max(s, 0.5),
        startAngle: .radians(.pi * 0.65), endAngle: .radians(.pi * 1.55),
        clockwise: false)
      ctx.stroke(
        rim,
        with: .color(rgb(236, 233, 221, 0.25 + lit * 0.3)),
        lineWidth: max(2 * s, 0.75))

      // Moon on the orbit.
      let ma = phase * 2.6 + 0.8
      let mx = cx + cos(ma) * orbitR
      let my = cy + sin(ma) * orbitR * 0.94
      let mr = max(15 * s, 2.5)
      ctx.fill(
        Path(ellipseIn: CGRect(x: mx - mr, y: my - mr, width: mr * 2, height: mr * 2)),
        with: .radialGradient(
          Gradient(colors: [rgb(245, 243, 236), rgb(169, 179, 164)]),
          center: CGPoint(x: mx - 5 * s, y: my - 6 * s),
          startRadius: 2 * s,
          endRadius: 17 * s))
    }
  }
}
