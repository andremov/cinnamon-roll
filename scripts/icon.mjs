// Draws the app icon: a cinnamon roll seen from an isometric angle.
//   node scripts/icon.mjs <folder>
// writes icon.svg, and icon-small.svg with less detail for 32 pixels and under.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = process.argv[2] ?? ".";
/** How much a circle is flattened by the viewing angle */
const TILT = 0.6;
/** Thickness of the slices the roll is stacked from */
const SLICE = 1;
const POINTS = 900;
const OVERLAP = 24;

/** Points along a spiral from the middle outwards: [x, y, distance from the middle] */
function spiral(startRadius, endRadius, turns, endAngle) {
  return Array.from({ length: POINTS + 1 }, (_, i) => {
    const t = i / POINTS;
    const angle = endAngle - (1 - t) * turns * 2 * Math.PI;
    const radius = startRadius + (endRadius - startRadius) * t;
    return [radius * Math.cos(angle), radius * Math.sin(angle), radius];
  });
}

function roll({ x, y, radius, height, rise, turns, dough, gap, endAngle }) {
  const pitch = dough + gap;
  const end = radius - dough / 2;
  const layers = spiral(end - turns * pitch, end, turns, endAngle);
  const filling = spiral(end - turns * pitch + pitch / 2, end - pitch / 2, turns - 1, endAngle);
  // The roll is `height` tall at the outside and climbs by `rise` towards the middle
  const heightAt = (r) => height + rise * (1 - Math.max(r, 0) / end) ** 0.9;
  const fillingHeightAt = (r) => heightAt(r) - gap * 0.7;

  const at = (z, inner) => `<g transform="translate(${x} ${(y + height - z).toFixed(1)}) scale(1 ${TILT})">${inner}</g>`;
  const line = (points, colour, width) =>
    points.length < 2
      ? ""
      : `<path d="M${points.map(([px, py]) => `${px.toFixed(1)} ${py.toFixed(1)}`).join("L")}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linejoin="round"/>`;
  const dot = ([px, py], colour, width) =>
    `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${width / 2}" fill="${colour}"/>`;

  /** A strip of the sloping top surface, each point at its own height */
  const surface = (points, heightOf, colour, width) => {
    const edge = (side) =>
      points.map(([px, py, r], i) => {
        const [ax, ay] = points[Math.max(i - 1, 0)];
        const [bx, by] = points[Math.min(i + 1, points.length - 1)];
        const scale = (side * width) / 2 / Math.hypot(bx - ax, by - ay);
        const sx = x + px - (by - ay) * scale;
        const sy = y + height + (py + (bx - ax) * scale) * TILT - heightOf(r);
        return `${sx.toFixed(2)} ${sy.toFixed(2)}`;
      });
    return points.length < 2 ? "" : `<path d="M${[...edge(1), ...edge(-1).reverse()].join("L")}Z" fill="${colour}"/>`;
  };

  const shadow = Math.min(radius, 205);
  let out = `<ellipse cx="${x + 14}" cy="${y + height + 10}" rx="${shadow}" ry="${shadow * TILT}" fill="#8f2c08" opacity=".45"/>`;
  // Stacked from the bottom up, so higher slices cover lower ones. Each slice
  // holds the part of the swirl that is taller than it, and the surface of
  // what ends there. The overlaps keep hairlines from showing between pieces.
  for (let z = 0; z <= height + rise + SLICE; z += SLICE) {
    const above = (points, heightOf) => points.filter((p) => heightOf(p[2]) >= z).length;
    const cinnamon = above(filling, fillingHeightAt);
    const cinnamonBelow = filling.filter((p) => fillingHeightAt(p[2]) >= z - SLICE).length;
    const tall = above(layers, heightAt);
    const tallBelow = layers.filter((p) => heightAt(p[2]) >= z - SLICE).length;

    out += at(z, line(filling.slice(0, cinnamon), "#6b2a0e", gap - 2));
    if (cinnamon < cinnamonBelow) {
      out += surface(filling.slice(Math.max(0, cinnamon - OVERLAP), cinnamonBelow), fillingHeightAt, "#6b2a0e", gap);
    }
    if (tall) {
      const whole = tall === layers.length;
      out += at(
        z,
        line(layers.slice(0, tall), "url(#side)", dough) +
          dot(layers[0], "url(#side)", dough) +
          (whole ? dot(layers.at(-1), "url(#side)", dough) : "")
      );
    }
    if (tall < tallBelow) {
      const top = layers.slice(Math.max(0, tall - OVERLAP), tallBelow);
      for (const [colour, width] of [["#f6d39a", dough], ["#ffe8c0", dough * 0.56]]) {
        if (tallBelow === layers.length) out += at(height, dot(layers.at(-1), colour, width));
        if (tall === 0) out += at(heightAt(layers[0][2]), dot(layers[0], colour, width));
        out += surface(top, heightAt, colour, width);
      }
    }
  }
  return out;
}

const icon = (options) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<defs><linearGradient id="side" gradientUnits="userSpaceOnUse" x1="-200" y1="0" x2="200" y2="0"><stop offset="0" stop-color="#eeb066"/><stop offset=".4" stop-color="#d98f40"/><stop offset="1" stop-color="#a2541c"/></linearGradient></defs>
<rect x="24" y="40" width="464" height="456" rx="104" fill="#b8400f"/><rect x="24" y="16" width="464" height="456" rx="104" fill="#ff5a1f"/>
${roll(options)}
</svg>
`;

const angle = { endAngle: Math.PI * 0.62 };
writeFileSync(
  join(OUT, "icon.svg"),
  icon({ x: 238, y: 222, radius: 200, height: 84, rise: 92, turns: 2.35, dough: 54, gap: 18, ...angle })
);
writeFileSync(
  join(OUT, "icon-small.svg"),
  icon({ x: 230, y: 222, radius: 226, height: 78, rise: 84, turns: 1.75, dough: 68, gap: 41, ...angle })
);
