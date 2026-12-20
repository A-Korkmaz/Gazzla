// Birkaç dosyanın ortak kullandığı küçük yardımcılar (eskiden main.ts içindeydi).
import { LANG } from "./i18n";

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// Süre kısaltmaları dile göre ("1 sa 20 dk" / "1 h 20 min" / "1 Std 20 Min").
const UNITS = LANG === "en" ? ["h", "min"] : LANG === "de" ? ["Std", "Min"] : ["sa", "dk"];

export function formatMinutes(min: number): string {
  const total = Math.round(min);
  const h = Math.floor(total / 60);
  const m = total % 60;
  const [H, M] = UNITS;
  if (h === 0) return `${m} ${M}`;
  return m === 0 ? `${h} ${H}` : `${h} ${H} ${m} ${M}`;
}

/** Proje adından sabit bir renk (her proje hep aynı renkte görünsün). */
export function projectColor(name: string): string {
  const palette = ["#7dd3fc", "#818cf8", "#c084fc", "#f472b6", "#ff9a3c", "#ffd166", "#34d399", "#60a5fa"];
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

/** Gece yarısından beri geçen dakikayı "09:05" gibi yazar. */
export function clockText(minOfDay: number): string {
  const h = Math.floor(minOfDay / 60) % 24;
  const m = minOfDay % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
