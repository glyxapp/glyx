// Decoration behind the dashboard, per skin (docs/themes.md §1 C): stars, gears, lanterns, leaves…
// Drawn once per skin from a fixed seed, so it looks the same on every start; skins.css places and
// animates it. Fewer pieces than docs/ui/themes.html: the window is drawn without the GPU.

function rnd(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

// Skins with a doodle wallpaper: a tile of faint line drawings under the rest of their scene
// (src/themes/patterns/<id>.svg or .webp, used as a mask in skins.css; docs/themes.md §1 C).
const DOODLES = new Set(["mochi", "nasa", "ocean", "lofi", "nature", "tet", "neon", "mecha", "aurora"]);

/** The decoration of skin `id` as HTML, "" for a skin without one. */
export function decoOf(id) {
  return (DOODLES.has(id) ? `<i class="doodle"></i>` : "") + sceneOf(id);
}

function sceneOf(id) {
  const r = rnd(id.length * 977 + 13);
  const stars = (n, maxTop = 100) => Array.from({ length: n }, () =>
    `<i class="star" style="left:${(r() * 100).toFixed(1)}%;top:${(r() * maxTop).toFixed(1)}%;animation-delay:${(r() * 3).toFixed(2)}s;opacity:${(0.3 + r() * 0.7).toFixed(2)}"></i>`).join("");
  switch (id) {
    case "nasa":
      return stars(60) + `<div class="orbit"></div><div class="planet"></div>`;
    case "ocean": {
      let s = "";
      for (let i = 0; i < 5; i++) s += `<i class="ray" style="left:${(8 + i * 19 + r() * 6).toFixed(1)}%;--a:${(-18 + r() * 14).toFixed(1)}deg;width:${(60 + r() * 120) | 0}px;animation-delay:-${(r() * 8).toFixed(1)}s"></i>`;
      for (let i = 0; i < 18; i++) { const z = (4 + r() * 14) | 0; s += `<i class="bub" style="left:${(r() * 100).toFixed(1)}%;width:${z}px;height:${z}px;animation-duration:${(12 + r() * 12).toFixed(1)}s;animation-delay:-${(r() * 24).toFixed(1)}s"></i>`; }
      // Glowing plankton, shown at night only.
      for (let i = 0; i < 30; i++) s += `<i class="plank" style="left:${(r() * 100).toFixed(1)}%;top:${(20 + r() * 80).toFixed(1)}%;animation-delay:-${(r() * 3).toFixed(1)}s"></i>`;
      return s + `<svg class="seabed" viewBox="0 0 1200 120" preserveAspectRatio="none"><path d="M0 70Q150 30 300 62T600 58T900 66T1200 50V120H0z" fill="#04233f"/><path d="M0 92Q200 60 400 88T800 84T1200 80V120H0z" fill="#021629"/></svg>`;
    }
    case "aurora": {
      const bands = [[40, 0, ""], [150, -6, "hue-rotate(50deg)"], [250, -11, "hue-rotate(-30deg)"]]
        .map(([top, d, f]) => `<i class="band" style="top:${top}px;animation-delay:${d}s;${f ? `filter:blur(34px) ${f}` : ""}"></i>`).join("");
      return stars(80, 75) + bands + `<svg class="peaks" viewBox="0 0 1200 220" preserveAspectRatio="none"><path d="M0 220V150L120 90L200 130L330 40L450 120L560 70L700 140L820 60L950 130L1060 80L1200 140V220z" fill="#071526"/><path d="M330 40L302 60L318 58L334 70L350 56L370 64zM820 60L798 78L812 76L828 86L846 74zM560 70L542 84L556 82L572 90z" fill="#d8eaf8" opacity=".8"/><path d="M0 220V180L160 140L300 175L470 130L640 180L800 145L980 185L1200 150V220z" fill="#030a14"/></svg>`;
    }
    case "neon":
      return `<div class="sun"></div><div class="floor"></div>`;
    case "liquid":
      // Its colour is the window's background, drawn again inside each card (skins.css --lw).
      return "";
    case "lofi": {
      const c = ["#ffb36b", "#ff7a59", "#ffd28a", "#7fd0c8", "#c49bd6"];
      let s = "";
      for (let i = 0; i < 16; i++) { const z = (20 + r() * 80) | 0; s += `<i class="bok" style="left:${(r() * 100).toFixed(1)}%;top:${(r() * 100).toFixed(1)}%;width:${z}px;height:${z}px;background:${c[i % c.length]};animation-delay:-${(r() * 7).toFixed(1)}s"></i>`; }
      const grooves = [44, 40, 36, 32, 28, 24].map((g) => `<circle cx="50" cy="50" r="${g}" fill="none" stroke="#2a201b" stroke-width=".6"/>`).join("");
      return s + `<div class="glassrain"></div><div class="mull"></div><svg class="vinyl" viewBox="0 0 100 100"><circle cx="50" cy="50" r="49" fill="#0b0807"/>${grooves}<circle cx="50" cy="50" r="15" fill="#e8a15c"/><circle cx="50" cy="50" r="2" fill="#0b0807"/><path d="M50 6a44 44 0 0 1 30 12" stroke="#5a4a40" stroke-width="1.2" fill="none"/></svg>`;
    }
    case "mecha": {
      let teeth = "";
      for (let i = 0; i < 12; i++) teeth += `<rect x="92" y="0" width="16" height="30" rx="2" transform="rotate(${i * 30} 100 100)"/>`;
      const gear = (c) => `<svg class="gear ${c}" viewBox="0 0 200 200" fill="#fff">${teeth}<circle cx="100" cy="100" r="76"/><circle cx="100" cy="100" r="30" fill="#000"/></svg>`;
      return gear("") + gear("g2");
    }
    case "project": {
      let s = `<svg class="chev" viewBox="0 0 200 150"><path d="M8 8h44l48 78 48-78h44l-92 134z"/><path d="M40 8l60 98 60-98" class="in"/></svg>`;
      for (let i = 0; i < 3; i++) s += `<i class="slash" style="animation-delay:-${(i * 2.6).toFixed(1)}s;${i === 1 ? "--c:#00e5ff" : ""}"></i>`;
      return s;
    }
    case "hextech": {
      let s = [1, 2, 3].map((n) => `<svg class="hex h${n}" viewBox="0 0 100 100"><polygon points="50,3 91,26 91,74 50,97 9,74 9,26" fill="none" stroke="#3fd0ff" stroke-width=".7"/><polygon points="50,15 81,32 81,68 50,85 19,68 19,32" fill="none" stroke="#d8b25a" stroke-width=".5" stroke-dasharray="2 3"/><circle cx="50" cy="50" r="12" fill="none" stroke="#d466e8" stroke-width=".4"/></svg>`).join("");
      for (let i = 0; i < 20; i++) s += `<i class="spk" style="left:${(r() * 100).toFixed(1)}%;animation-duration:${(10 + r() * 14).toFixed(1)}s;animation-delay:-${(r() * 24).toFixed(1)}s"></i>`;
      return s;
    }
    case "mochi": {
      const ch = ["✦", "♡", "☆", "✧", "♥", "✿"];
      let s = `<i class="moon"></i>`;
      for (let i = 0; i < 16; i++) s += `<span class="spark" style="left:${(r() * 100).toFixed(1)}%;top:${(r() * 100).toFixed(1)}%;font-size:${(12 + r() * 22) | 0}px;animation-delay:${(r() * 6).toFixed(2)}s">${ch[i % ch.length]}</span>`;
      return s;
    }
    case "nature": {
      const c = ["#7cc95a", "#3aa655", "#a4dc6c", "#f2b429", "#f0705a", "#5aa84a"];
      let s = `<i class="glow"></i>`;
      for (let i = 0; i < 10; i++) s += `<svg class="leaf" viewBox="0 0 24 24" style="left:${(r() * 100).toFixed(1)}%;width:${(14 + r() * 18) | 0}px;animation-duration:${(16 + r() * 14).toFixed(1)}s;animation-delay:-${(r() * 26).toFixed(1)}s"><path d="M4 20C4 10 10 4 20 4c0 10-6 16-16 16z" fill="${c[i % c.length]}"/><path d="M4 20L15 9" stroke="#fff" stroke-opacity=".45" stroke-width="1"/></svg>`;
      for (let i = 0; i < 16; i++) s += `<i class="firefly" style="left:${(r() * 100).toFixed(1)}%;top:${(25 + r() * 70).toFixed(1)}%;animation-delay:-${(r() * 6).toFixed(1)}s"></i>`;
      // Back to front: the far hill, the trees on it, the near hill over their feet, the meadow.
      const hill = (cls, d) => `<svg class="hills ${cls}" viewBox="0 0 1200 160" preserveAspectRatio="none"><path d="${d}"/></svg>`;
      return s + hill("far", "M0 90Q260 20 560 80T1200 60V160H0z") + `<i class="trees"></i>` + hill("near", "M0 120Q300 70 640 112T1200 100V160H0z") + `<i class="meadow"></i>`;
    }
    case "tet": {
      const flower = `<g fill="currentColor"><ellipse cy="-4.6" rx="3.3" ry="4.6"/><ellipse cy="-4.6" rx="3.3" ry="4.6" transform="rotate(72)"/><ellipse cy="-4.6" rx="3.3" ry="4.6" transform="rotate(144)"/><ellipse cy="-4.6" rx="3.3" ry="4.6" transform="rotate(216)"/><ellipse cy="-4.6" rx="3.3" ry="4.6" transform="rotate(288)"/></g><circle r="2" fill="#c0561b"/>`;
      let s = "";
      for (const [x, w, d] of [[1.5, 84, 0], [9, 64, -1.2], [88, 70, -0.8], [96, 86, -1.6]]) {
        const L = Math.round(20 + r() * 60);
        s += `<svg class="lantern" viewBox="0 0 60 ${L + 120}" style="left:${x}%;width:${w}px;animation-delay:${d}s"><path d="M30 0V${L}" stroke="#d99a1e" stroke-width="1.5"/><rect x="21" y="${L}" width="18" height="7" rx="1.5" fill="#d99a1e"/>`
          + `<ellipse cx="30" cy="${L + 31}" rx="27" ry="25" fill="#d4141f"/><ellipse cx="22" cy="${L + 24}" rx="8" ry="12" fill="#ff6a4a" opacity=".35"/>`
          + `<path d="M30 ${L + 7}V${L + 55}M17 ${L + 10}Q10 ${L + 31} 17 ${L + 52}M43 ${L + 10}Q50 ${L + 31} 43 ${L + 52}" stroke="#f2b33a" stroke-opacity=".75" fill="none"/>`
          + `<rect x="21" y="${L + 54}" width="18" height="7" rx="1.5" fill="#d99a1e"/><path d="M30 ${L + 61}v6" stroke="#d99a1e" stroke-width="2"/><path d="M25 ${L + 67}h10l-1.5 30h-7z" fill="#e8312f"/></svg>`;
      }
      for (let i = 0; i < 14; i++) s += `<svg class="faller" viewBox="-10 -10 20 20" style="left:${(r() * 100).toFixed(1)}%;width:${(10 + r() * 14) | 0}px;color:${i % 3 ? "#ffc928" : "#f59ab5"};animation-duration:${(14 + r() * 14).toFixed(1)}s;animation-delay:-${(r() * 26).toFixed(1)}s">${flower}</svg>`;
      return s;
    }
    default:
      return "";
  }
}
