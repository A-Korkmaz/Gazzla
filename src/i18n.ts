// Dil desteği: Türkçe (asıl dil), English, Deutsch.
//
// Nasıl çalışıyor (C++ benzetmesiyle): kodda yazılar Türkçe kalıyor. EN/DE için birer
// std::map<string, string> var: anahtar Türkçe metin, değer çevirisi (src/lang/en.ts, de.ts); dillerin listesi src/lang/index.ts.
//  - Ekrana çizilen her yazı (DOM) bir gözlemci (MutationObserver) ile otomatik çevrilir:
//    yazı tablodaysa karşılığı konur, değilse kalıplara (PATTERNS: sayı içeren yazılar) bakılır.
//  - DOM'a girmeyen yazılar (bildirim, confirm) için kodda t("...") kullanılır.
//  - Dil değişince sayfa yenilenir; böylece her şey baştan doğru dilde çizilir.
// Kullanıcının kendi yazdıkları (proje adı, sohbet, AI cevabı) çevrilmesin diye
// o kutulara data-no-i18n konur.
import { KEYS } from "./config";
import { FALLBACK_LANG, LANG_CODES, LANGS, type Lang, type Pattern } from "./lang";

const isLang = (x: string | null): x is Lang => LANG_CODES.includes(x as Lang);

function detect(): Lang {
  try {
    const saved = localStorage.getItem(KEYS.lang);
    if (isLang(saved)) return saved;
  } catch {
    /* gizli pencere */
  }
  // "de-CH" → "de". Tarayıcının dil listesindeki ilk tanıdığımız dil.
  for (const nav of navigator.languages ?? [navigator.language]) {
    const code = nav.toLowerCase().split("-")[0];
    if (isLang(code)) return code;
  }
  return FALLBACK_LANG;
}

export const LANG: Lang = detect();
/** Tarih/saat biçimi için (toLocaleDateString vb.). */
export const LOCALE = LANGS[LANG].locale;

const DICT: Record<string, string> | undefined = LANGS[LANG].dict;
const PATTERNS: Pattern[] = LANGS[LANG].patterns ?? [];

// Yalnız geliştirmede: sözlükte karşılığı bulunamayan yazılar. Konsolda `__i18nMissing` yazınca görünür.
// (C++'taki assert gibi: yayında hiç çalışmaz, geliştirirken eksik çeviriyi hemen gösterir.)
const missing = new Set<string>();
const produced = new Set<string>(); // bizim ürettiğimiz çeviriler; onlar eksik sayılmaz
if (import.meta.env.DEV && DICT) (window as unknown as { __i18nMissing: Set<string> }).__i18nMissing = missing;

export function setLang(lang: Lang): void {
  try {
    localStorage.setItem(KEYS.lang, lang);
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
  if (out === undefined) {
    if (import.meta.env.DEV && !produced.has(norm)) missing.add(norm);
    return text;
  }
  if (import.meta.env.DEV) produced.add(out.replace(/\s+/g, " ").trim());
  const lead = text.match(/^\s*/)![0];
  const trail = text.match(/\s*$/)![0];
  return lead + out + trail;
}

/** Kodda: t("Kaydedildi") ya da t("{n} dk kaldı", { n: 5 }). Önce çevirir, sonra değerleri yerleştirir. */
export function t(text: string, vars?: Record<string, string | number>): string {
  let out = DICT?.[text] ?? text;
  if (import.meta.env.DEV && DICT && !(text in DICT)) missing.add(text);
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v));
  if (import.meta.env.DEV) out.split(/<[^>]*>/).forEach((s) => produced.add(s.replace(/\s+/g, " ").trim()));
  return out;
}

/** "Türkçe / English / Deutsch" seçici (HTML). Tıklama bindLangPicker ile bağlanır. */
export function langPickerHtml(extraClass = ""): string {
  const item = (l: Lang) =>
    `<button type="button" class="lang-opt ${LANG === l ? "active" : ""}" data-lang="${l}">${LANGS[l].label}</button>`;
  return `<div class="lang-picker ${extraClass}" role="group" aria-label="Dil / Language / Sprache" data-no-i18n>
    ${LANG_CODES.map(item).join("")}</div>`;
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

const ATTRS = ["placeholder", "title", "aria-label", "alt"];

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
