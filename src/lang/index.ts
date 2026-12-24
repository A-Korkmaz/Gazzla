// Dillerin kaydı. Yeni dil eklemek = src/lang/xx.ts dosyası + aşağıya bir satır.
// Seçici, tarayıcı dilini tanıma, tarih biçimi, birimler ve Gazzla AI'nin cevap dili hep buradan okunur.
import { DE, DE_PATTERNS } from "./de";
import { EN, EN_PATTERNS } from "./en";

export type Pattern = [RegExp, string | ((...m: string[]) => string)];

export interface LangDef {
  label: string; // seçicideki kısa ad
  locale: string; // tarih/saat biçimi ve gün adları
  units: [hour: string, minute: string]; // "1 sa 20 dk"
  aiName: string; // sistem komutunda (Türkçe): "Kullanıcıya ... konuş"
  aiRule?: string; // İngilizce adı; varsa modele ayrıca "hep bu dilde cevap ver" denir
  startWords: RegExp; // sohbette "seansı şimdi başlat" isteği sayılan sözler
  dict?: Record<string, string>; // yoksa: kodda yazılı olan dil (Türkçe)
  patterns?: Pattern[];
}

const REGISTRY = {
  tr: {
    label: "TR",
    locale: "tr-TR",
    units: ["sa", "dk"],
    aiName: "Türkçe",
    // "başlayacağım" gibi gelecek zaman sayılmaz.
    startWords: /başlat|başlayalım|başlıyorum|başla(?=[\s!.,]|$)|hemen|şimdi|hadi/i,
  },
  en: {
    label: "EN",
    locale: "en-GB",
    units: ["h", "min"],
    aiName: "İngilizce",
    aiRule: "English",
    startWords: /\b(start|begin|go|now)\b/i,
    dict: EN,
    patterns: EN_PATTERNS,
  },
  de: {
    label: "DE",
    locale: "de-CH",
    units: ["Std", "Min"],
    aiName: "Almanca",
    aiRule: "German (Deutsch)",
    startWords: /\b(starten?|beginnen?|los|jetzt|sofort)\b/i,
    dict: DE,
    patterns: DE_PATTERNS,
  },
} satisfies Record<string, LangDef>;

export type Lang = keyof typeof REGISTRY;
export const LANGS: Record<Lang, LangDef> = REGISTRY;
export const LANG_CODES = Object.keys(REGISTRY) as Lang[];
/** Tarayıcının dillerinden hiçbiri yoksa. */
export const FALLBACK_LANG: Lang = "en";
