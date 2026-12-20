// Dil desteği: Türkçe (asıl dil), English, Deutsch.
//
// Nasıl çalışıyor (C++ benzetmesiyle): kodda yazılar Türkçe kalıyor. EN/DE için birer
// std::map<string, string> var: anahtar Türkçe metin, değer çevirisi (src/lang/en.ts, de.ts).
//  - Ekrana çizilen her yazı (DOM) bir gözlemci (MutationObserver) ile otomatik çevrilir:
//    yazı tablodaysa karşılığı konur, değilse kalıplara (PATTERNS: sayı içeren yazılar) bakılır.
//  - DOM'a girmeyen yazılar (bildirim, confirm) için kodda t("...") kullanılır.
//  - Dil değişince sayfa yenilenir; böylece her şey baştan doğru dilde çizilir.
// Kullanıcının kendi yazdıkları (proje adı, sohbet, AI cevabı) çevrilmesin diye
// o kutulara data-no-i18n konur.
import { EN, EN_PATTERNS } from "./lang/en";
import { DE, DE_PATTERNS } from "./lang/de";

export type Lang = "tr" | "en" | "de";
export type Pattern = [RegExp, string | ((...m: string[]) => string)];

const KEY = "gazzla.lang";

function detect(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "tr" || saved === "en" || saved === "de") return saved;
  } catch {
    /* gizli pencere */
  }
  const nav = (navigator.languages?.[0] ?? navigator.language ?? "").toLowerCase();
  if (nav.startsWith("tr")) return "tr";
  if (nav.startsWith("de")) return "de";
  return "en";
}

export const LANG: Lang = detect();
/** Tarih/saat biçimi için (toLocaleDateString vb.). */
export const LOCALE = LANG === "tr" ? "tr-TR" : LANG === "de" ? "de-CH" : "en-GB";

const DICT: Record<string, string> | null = LANG === "en" ? EN : LANG === "de" ? DE : null;
const PATTERNS: Pattern[] = LANG === "en" ? EN_PATTERNS : LANG === "de" ? DE_PATTERNS : [];

export function setLang(lang: Lang): void {
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    /* önemli değil */
  }
  location.reload();
}

/** Tek bir metni çevir (boşlukları koruyarak). Bulunamazsa olduğu gibi döner. */
export function tr(text: string): string {
  if (!DICT) return text;
  const core = text.trim();
  if (!core || !/[A-Za-zÇĞİÖŞÜçğıöşü]/.test(core)) return text;
  const norm = core.replace(/\s+/g, " ");
  let out = DICT[norm];
  if (out === undefined) {
    for (const [re, rep] of PATTERNS) {
      const m = norm.match(re);
      if (m && m[0].length === norm.length) {
        out = typeof rep === "string" ? norm.replace(re, rep) : rep(...m);
        break;
      }
    }
  }
  if (out === undefined) return text;
  const lead = text.match(/^\s*/)![0];
  const trail = text.match(/\s*$/)![0];
  return lead + out + trail;
}

/** Kodda: t("Kaydedildi") ya da t("{n} dk kaldı", { n: 5 }). Önce çevirir, sonra değerleri yerleştirir. */
export function t(text: string, vars?: Record<string, string | number>): string {
  let out = DICT?.[text] ?? text;
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v));
  return out;
}

/** "Türkçe / English / Deutsch" seçici (HTML). Tıklama bindLangPicker ile bağlanır. */
export function langPickerHtml(extraClass = ""): string {
  const item = (l: Lang, label: string) =>
    `<button type="button" class="lang-opt ${LANG === l ? "active" : ""}" data-lang="${l}" data-no-i18n>${label}</button>`;
  return `<div class="lang-picker ${extraClass}" role="group" aria-label="Dil / Language / Sprache">
    ${item("tr", "TR")}${item("en", "EN")}${item("de", "DE")}</div>`;
}

export function bindLangPicker(root: ParentNode = document): void {
  root.querySelectorAll<HTMLButtonElement>(".lang-opt").forEach((b) =>
    b.addEventListener("click", () => {
      const l = b.dataset.lang as Lang;
      if (l !== LANG) setLang(l);
    }),
  );
}

// ---------- DOM çevirmeni ----------

const ATTRS = ["placeholder", "title", "aria-label"];

function skip(node: Node): boolean {
  const el = node instanceof Element ? node : node.parentElement;
  return !!el?.closest("[data-no-i18n], script, style, textarea, code, pre");
}

function translateText(node: Text): void {
  const v = node.nodeValue;
  if (!v || skip(node)) return;
  const out = tr(v);
  if (out !== v) node.nodeValue = out;
}

function translateEl(el: Element): void {
  if (skip(el)) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v) {
      const out = tr(v);
      if (out !== v) el.setAttribute(a, out);
    }
  }
}

function translateTree(root: Node): void {
  if (root instanceof Text) return translateText(root);
  if (!(root instanceof Element)) return;
  translateEl(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n = walker.nextNode();
  while (n) {
    if (n instanceof Text) translateText(n);
    else translateEl(n as Element);
    n = walker.nextNode();
  }
}

/** main.ts açılışta çağırır. Türkçe seçiliyse hiçbir şey yapmaz. */
export function startI18n(): void {
  document.documentElement.lang = LANG;
  if (!DICT) return;
  document.title = tr(document.title);
  translateTree(document.body);
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "characterData") translateText(m.target as Text);
      else if (m.type === "attributes") translateEl(m.target as Element);
      else m.addedNodes.forEach(translateTree);
    }
  }).observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRS,
  });
}
