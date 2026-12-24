// Birkaç dosyanın ortak kullandığı küçük yardımcılar (eskiden main.ts içindeydi).
import { GENERAL, NEUTRAL_COLOR, PROJECT_COLORS } from "./config";
import { LANG } from "./i18n";
import { LANGS } from "./lang";

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Kullanıcının yazdığı ad (proje, blok, dosya): çevrilmesin diye işaretli kutuda. */
export function userText(text: string): string {
  return `<span data-no-i18n>${escapeHtml(text)}</span>`;
}

/** Proje adı; proje yoksa "Genel çalışma" (bu çevrilir). */
export function subjectText(name: string | undefined): string {
  return !name || name === GENERAL ? GENERAL : userText(name);
}

/** İki ad aynı mı? Büyük/küçük harf fark etmez; Türkçe I/ı/İ/i de aynı sayılır ("ANALYSIS I" = "analysis i"). */
export function sameName(a: string, b: string): boolean {
  const fold = (s: string) => s.trim().toLocaleLowerCase("tr").replaceAll("ı", "i");
  return fold(a) === fold(b);
}

// Süre kısaltmaları dile göre ("1 sa 20 dk" / "1 h 20 min" / "1 Std 20 Min").
const UNITS = LANGS[LANG].units;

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
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PROJECT_COLORS[h % PROJECT_COLORS.length];
}

/** Projenin rengi; projesiz çalışma ("Genel çalışma") nötr renkte. */
export function subjectColor(name: string | undefined): string {
  return !name || name === GENERAL ? NEUTRAL_COLOR : projectColor(name);
}

/** Gece yarısından beri geçen dakikayı "09:05" gibi yazar. */
export function clockText(minOfDay: number): string {
  const h = Math.floor(minOfDay / 60) % 24;
  const m = minOfDay % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
