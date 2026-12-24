// Uygulamanın bütün ayarları tek yerde. C++'taki "config.h" gibi: bir sayı ya da adres değişecekse
// sadece burası değişir; ekranlar, kontroller ve hata yazıları buradan okur.
// Buraya yalnız herkese açık değerler yazılır. Gizli anahtarlar Supabase / Netlify gizlilerinde durur.

export const APP = {
  name: "Gazzla",
  author: "Ahmet Emre Korkmaz",
};

/** Dış servislerin adresleri. Hepsi tarayıcıda zaten görünür (gizli değil). */
export const SERVICES = {
  supabaseUrl: "https://oeloqmdhffbehavolwik.supabase.co",
  // "publishable" anahtar: verileri koruyan şey bu değil, Supabase'deki RLS kuralları.
  // (Asla "secret" ya da "service_role" anahtarı koyma.)
  supabaseKey: "sb_publishable_rbHGP0wdh0D5xxkw5_CDjA_k8OM2TzI",
  // Google Cloud Console'daki OAuth istemci kimliği. Boşsa Google bölümü hiç gösterilmez.
  googleClientId: "338053954914-m8ci04o7d7oud5j2pj8i8jbbft057sjf.apps.googleusercontent.com" as string,
  aiFunction: "gazzla-ai", // Supabase fonksiyonu
  geoPath: "/api/geo", // ülke fişini veren adres (site neredeyse orada: şimdi Netlify)
};

/** Çalışma seansı (dakika). */
export const SESSION = {
  min: 1,
  max: 600,
  step: 5, // − / + düğmeleri
  openMax: 12 * 60, // süresiz seansın üst sınırı
  awayMin: 5, // uygulama bundan uzun kapalı kaldıysa "o arada çalıştın mı?" diye sorulur
  aiDefault: 50, // Gazzla AI süre söylemezse
  presets: [
    { min: 15, label: "Isınma" },
    { min: 25, label: "Klasik" },
    { min: 45, label: "Derin" },
    { min: 60, label: "Uzun" },
    { min: 90, label: "Maraton" },
  ],
};

/** Hedef düzenleme kutuları. unit "dk" ise sayılar dakika, "sa" ise saat. */
export const GOALS = {
  daily: { unit: "dk", presets: [60, 120, 180, 240, 300] },
  weekly: { unit: "sa", presets: [5, 10, 15, 20, 30] },
  project: { unit: "sa", presets: [2, 4, 6, 8, 10] },
  projectDefaultMin: 300, // hedefi olmayan projede kutunun ilk değeri
} as const;

/** Program (timetable) blokları (dakika). */
export const BLOCK = {
  min: 10, // en kısa blok
  defaultStart: 9 * 60,
  defaultLength: 120,
  startMax: 90, // "Programda şimdi" kartı en fazla bu kadarlık seans başlatır
  soon: 15, // başlamasına bu kadar kalan takvim etkinliği kartta görünür
};

/** Yazı uzunlukları (karakter). usernameMin/Max veritabanındaki kuralla aynı olmalı (supabase/02_friends.sql). */
export const LENGTH = {
  usernameMin: 3,
  usernameMax: 20,
  localName: 30,
  project: 40,
  blockTitle: 60,
  passwordMin: 6,
};

/** Gazzla AI (tarayıcı tarafı). Günlük haklar ve modeller sunucuda: supabase/functions/gazzla-ai. */
export const AI = {
  maxChats: 20, // mod başına saklanan sohbet
  maxChatsWhenFull: 5, // cihazın deposu dolarsa
  chatTitle: 60,
  nudgeAt: { coach: 8, study: 6 }, // bu kadar mesajdan sonra "yeni sohbete geç" önerisi
  history: { coach: 20, files: 12, excerpts: 8 }, // modele giden son mesaj sayısı
  excerptBudget: 7000, // alıntı yolunda soruya eklenen en çok karakter
  // Mikrofon: ses eşiği ve ms cinsinden süreler
  voice: { threshold: 0.02, silence: 1500, noSpeech: 8000, max: 60_000 },
};

/** Ders asistanına eklenebilen dosyalar. Dosya seçici ve kontrol ikisi de bu listeden üretilir. */
export const FILES = {
  maxMb: 50,
  types: [
    { ext: "pdf", mime: "application/pdf" },
    { ext: "txt", mime: "text/plain" },
    { ext: "md", mime: "text/plain" },
    { ext: "csv", mime: "text/csv" },
    { ext: "png", mime: "image/png" },
    { ext: "jpg", mime: "image/jpeg" },
    { ext: "jpeg", mime: "image/jpeg" },
    { ext: "webp", mime: "image/webp" },
    { ext: "heic", mime: "image/heic" },
    { ext: "heif", mime: "image/heif" },
  ],
};

/** Ne sıklıkla (ms). */
export const EVERY = {
  activeSave: 5_000, // süren seans cihaza yazılır (uygulama kapanırsa kaybolmasın)
  hype: 60_000, // çalışırken gaz mesajı değişir
  friends: 30_000, // arkadaş listesi / "şu an çalışıyor"
  blockCheck: 20_000, // çalışma bloğu başladı mı
};

/** Projesiz çalışmanın adı ve rengi (sabit bloklar da bu renkte). */
export const GENERAL = "Genel çalışma";
export const NEUTRAL_COLOR = "#94a0b8";
export const PROJECT_COLORS = ["#7dd3fc", "#818cf8", "#c084fc", "#f472b6", "#ff9a3c", "#ffd166", "#34d399", "#60a5fa"];

/** localStorage anahtarları. Bir anahtarın DEĞERİNİ değiştirme: cihazlardaki eski kayıtlar bulunamaz olur. */
export const KEYS = {
  sessions: "gazzla.sessions",
  active: "gazzla.active", // süren seans
  settings: "gazzla.settings",
  pendingSync: "gazzla.pendingSync",
  syncOwner: "gazzla.syncOwner",
  subjects: "gazzla.subjects",
  subjectGoals: "gazzla.subjectGoals",
  pendingProjects: "gazzla.pendingProjects",
  projectsSyncOwner: "gazzla.projectsSyncOwner",
  timetable: "gazzla.timetable",
  pendingTimetable: "gazzla.pendingTimetable",
  timetableSyncOwner: "gazzla.timetableSyncOwner",
  gcal: "gazzla.gcal",
  gcalExternal: "gazzla.gcalExternal",
  gcalProbe: "gazzla.gcalProbe",
  displayName: "gazzla.displayName",
  menuCollapsed: "gazzla.menuCollapsed",
  seenLanding: "gazzla.seenLanding",
  lang: "gazzla.lang",
  aiMode: "gazzla.aiMode",
  aiNotice: "gazzla.aiNotice",
  aiVoice: "gazzla.aiVoice",
  aiChats: "gazzla.aiChats",
} as const;
