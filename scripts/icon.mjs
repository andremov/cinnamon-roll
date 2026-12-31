// Draws the app icon: a cinnamon roll seen from an isometric angle.
//   node scripts/icon.mjs <folder>
// writes icon.svg, and icon-small.svg with less detail for 32 pixels and under.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = process.argv[2] ?? ".";
/** How much a circle is flattened by the viewing angle */
const TILT = 0.6;

/** A spiral of dough, or of the cinnamon between its layers, as an SVG path */
function spiral(startRadius, endRadius, turns, endAngle) {
  const steps = 240;
  let path = "";
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const angle = endAngle - (1 - t) * turns * 2 * Math.PI;
    const radius = startRadius + (endRadius - startRadius) * t;
    path += `${i ? "L" : "M"}${(radius * Math.cos(angle)).toFixed(1)} ${(radius * Math.sin(angle)).toFixed(1)}`;
  }
  return path;
}

function roll({ x, y, radius, height, turns, dough, gap, endAngle }) {
  const pitch = dough + gap;
  const end = radius - dough / 2;
  const doughPath = spiral(end - turns * pitch, end, turns, endAngle);
  const fillingPath = spiral(end - turns * pitch + pitch / 2, end - pitch / 2, turns - 1, endAngle);
  const at = (drop, inner) => `<g transform="translate(${x} ${y + drop}) scale(1 ${TILT})">${inner}</g>`;
  const line = (path, colour, width) =>
    `<path d="${path}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

  let out = `<ellipse cx="${x + 14}" cy="${y + height + 10}" rx="${Math.min(radius, 205)}" ry="${Math.min(radius, 205) * TILT}" fill="#8f2c08" opacity=".45"/>`;
  // The sides are the same swirl stacked from the bottom up. The filling stops just short of the top.
  for (let drop = height; drop > 0; drop -= 2) {
    if (drop > gap * 0.6) out += at(drop, line(fillingPath, "#6b2a0e", gap + 6));
    out += at(drop, line(doughPath, "url(#side)", dough));
  }
  out += at(0, line(doughPath, "#f6d39a", dough));
  out += at(-1, line(doughPath, "#ffe8c0", dough * 0.56));
  return out;
}

const icon = (options) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<defs><linearGradient id="side" gradientUnits="userSpaceOnUse" x1="-200" y1="0" x2="200" y2="0"><stop offset="0" stop-color="#eeb066"/><stop offset=".4" stop-color="#d98f40"/><stop offset="1" stop-color="#a2541c"/></linearGradient></defs>
<rect x="24" y="40" width="464" height="456" rx="104" fill="#b8400f"/><rect x="24" y="16" width="464" height="456" rx="104" fill="#ff5a1f"/>
${roll(options)}
</svg>
`;

writeFileSync(join(OUT, "icon.svg"), icon({ x: 238, y: 192, radius: 200, height: 108, turns: 2.35, dough: 54, gap: 18, endAngle: Math.PI * 0.62 }));
writeFileSync(join(OUT, "icon-small.svg"), icon({ x: 230, y: 196, radius: 226, height: 100, turns: 1.75, dough: 68, gap: 41, endAngle: Math.PI * 0.62 }));
