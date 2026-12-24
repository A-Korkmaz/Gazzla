// Uygulamanın giriş noktası: ekranı çizer ve düğmeleri bağlar.
// Akış: süre gir → çalış → bitince ara mı, yeni seans mı?

import { bindLangPicker, langPickerHtml, LOCALE, startI18n, t, tr } from "./i18n";
import "./style.css";
import { initLanding } from "./landing";
import { canOfferInstall, initPwa, promptInstall } from "./pwa";
import { clearActive, loadActive, saveActive, whenOwner, workedUntilSeen } from "./active";
import { CountdownTimer } from "./timer";
import {
  addSession,
  currentStreak,
  addSubject,
  cancelSession,
  dayKey,
  workMinutesOn,
  loadSessions,
  findSubject,
  loadSubjects,
  removeSubject,
  renameSubject,
  lastSevenDays,
  loadSettings,
  saveSettings,
  statsBySubject,
  weekPauseCount,
  todayWorkMinutes,
  weekWorkMinutes,
  subjectGoal,
  setSubjectGoal,
  GENERAL,
} from "./storage";
import { hype } from "./hype";
import { chime, confetti, toast } from "./effects";
import { sync } from "./sync";
import {
  acceptRequest,
  clearPresence,
  getMyProfile,
  isActive,
  loadActiveFriends,
  loadFriendsOverview,
  normalizeUsername,
  removeFriendship,
  saveUsername,
  sendFriendRequest,
  setPresence,
  type FriendsOverview,
  type Presence,
  type Profile,
} from "./friends";
import {
  getCurrentUser,
  onAuthChange,
  signIn,
  signOut,
  signUp,
  type AuthUser,
} from "./supabase";
import type { Session } from "./types";
import { clockText, escapeHtml, formatMinutes, projectColor, subjectColor, subjectText, userText } from "./util";
import { blocksOn, renameBlocksSubject } from "./timetable";
import { nowBlockHtml, renderTimetable, weekPlanCardHtml, type TimetableCtx } from "./timetableView";
import { fetchExternal, gcalSync, onGcalChange } from "./gcal";
import { PROMPT_LOCALE, renderAssistant, type AssistantCtx } from "./assistant";
import { EVERY, GOALS, KEYS, LENGTH, SESSION } from "./config";

type Phase = "idle" | "work" | "break" | "askNext";

const app = document.querySelector<HTMLElement>("#app")!;
const settings = loadSettings();
let phase: Phase = "idle";
let view: "timer" | "stats" | "goals" | "subjects" | "account" | "friends" | "timetable" | "assistant" = "timer";
let goalsEdit: string | undefined; // hedefler sayfasında düzenlenen: "daily", "weekly" ya da "p:<proje>"
// Arkadaşlar
let myProfile: Profile | null | undefined; // undefined = henüz yüklenmedi, null = kullanıcı adı yok
let friendsData: FriendsOverview | undefined;
let friendsError: string | undefined;
let confirmRemoveFriend: string | undefined; // çıkarılmak üzere onay bekleyen arkadaşın id'si
let activeFriends: (Profile & { presence: Presence })[] = []; // şu an aktif arkadaşlar
let authUser: AuthUser | null = null; // giriş yapılmamışsa null
let authMode: "signin" | "signup" = "signin"; // hesap ekranında giriş mi kayıt mı gösteriliyor
let authBusy = false; // istek giderken butonlar kilitli olsun (iki kez basılmasın)
let syncState: "idle" | "syncing" | "error" = "idle";
let syncError: string | undefined;
let lastSyncAt: number | undefined;
let editingSubject: string | undefined; // adı değiştirilen ders
let confirmDelete: string | undefined; // silinmek üzere onay bekleyen ders
let currentSubject: string | undefined = settings.lastSubject; // en son seçilen ders hatırlanır
let phaseTotalMs = 0; // şu anki seansın toplam süresi (halkayı doldurmak için)
// Süresiz seans: "şimdi başlıyorum, bitirince kaydet". İçeride yine geri sayım var ama sınırı çok uzun
// (SESSION.openMax); ekranda geçen süre ileri doğru gösterilir, kullanıcı "Bitir"e basınca kaydedilir.
let openEnded = false;
let sessionId = ""; // süren seansın kimliği (active.ts'teki kopyayla aynı)
let awayMs = 0; // seans sürerken uygulama bu kadar kapalı kaldı; "o arada çalıştın mı?" sorusu bekliyor
let ownsActive = false; // cihazdaki "süren seans" kaydını bu sekme mi tutuyor
let activeSavedAt = 0;

function localName(): string {
  try {
    return localStorage.getItem(KEYS.displayName)?.trim() ?? "";
  } catch {
    return "";
  }
}

/**
 * Gaz mesajlarında hitap edilen ad. Girişliyse Gazzla kullanıcı adı (Hesap sayfasından değiştirilir),
 * yoksa e-postanın @ öncesi. Girişsizse bu cihazda seçilen ad ya da boş (adsız mesaj).
 */
function userName(): string {
  if (!authUser) return localName();
  const raw = myProfile?.username || authUser.email.split("@")[0] || "";
  const word = raw.split(/[._\-\d+]+/).find(Boolean) ?? "";
  return word ? word.charAt(0).toLocaleUpperCase(LOCALE) + word.slice(1) : "";
}
let hypeMessage = hype.start(userName());
let hypeInterval: number | undefined;
type GoalKind = "daily" | "weekly" | "subject";
let editingGoal: GoalKind | undefined; // hangi hedef düzenleniyor (yoksa hiçbiri)
// Ders modu: sol menüden bir derse girildiyse o dersin adı. Bu modda zamanlayıcı o derse kilitlenir
// ve ekranda o dersin hedefi ve istatistikleri görünür. undefined = ana ekran.
let focusSubject: string | undefined;
let presetMin: number | undefined; // Gazzla AI'nin ayarladığı süre; zamanlayıcının süre kutusu bununla açılır
let menuOpen = false;
// Bilgisayarda sol menü daraltılmış mı (yalnız ikonlar)? Seçim bu cihazda hatırlanır.
let menuCollapsed = (() => {
  try {
    return localStorage.getItem(KEYS.menuCollapsed) === "1";
  } catch {
    return false;
  }
})();

// Halkanın çevresi: 2 * pi * r. SVG'de r = 110.
const RING_CIRCUMFERENCE = 2 * Math.PI * 110;

const timer = new CountdownTimer(
  (remainingMs) => updateRunningView(remainingMs),
  () => finishPhase(),
);

// ---------- Yardımcılar ----------

function formatTime(ms: number): string {
  const totalSec = Math.ceil(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Süresiz seansta geçen süre: "12:34" ya da bir saati geçince "1:02:34". */
function formatElapsed(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Sayacın ortasındaki yazı: geri sayımda kalan, süresizde geçen süre. */
function clockNow(remainingMs: number): string {
  return openEnded ? formatElapsed(phaseTotalMs - remainingMs) : formatTime(remainingMs);
}

/** Süren seansı cihaza yazar; uygulama kapanırsa açılışta restoreActive() geri getirir. */
function persistActive(): void {
  if (awayMs) return; // soru bekliyor: kayıtta kapanma anı durmalı
  if (!ownsActive || !timer.running || (phase !== "work" && phase !== "break")) return;
  activeSavedAt = Date.now();
  saveActive({
    ...timer.state,
    id: sessionId,
    kind: phase,
    subject: currentSubject,
    openEnded,
    totalMs: phaseTotalMs,
    seenAt: activeSavedAt,
  });
}

/** Uygulama seans sürerken kapanmışsa seansı geri getirir. Kaydın sahibi olunca bir kez çalışır. */
function restoreActive(): void {
  ownsActive = true;
  const a = loadActive();
  if (!a) return persistActive();
  if (loadSessions().some((s) => s.id === a.id)) {
    clearActive(); // kaydedilmiş ama kopyası silinememiş
    return persistActive();
  }
  if (timer.running) {
    // Bu sekmede başka bir seans sürüyor: eskisini kapandığı ana kadar kaydet.
    const durationMs = workedUntilSeen(a);
    if (durationMs >= 1000) {
      addSession({
        id: a.id,
        kind: a.kind,
        startedAt: a.startedAt,
        durationMs,
        subject: a.kind === "work" ? a.subject : undefined,
        pauseCount: a.pauseCount || undefined,
      });
      runSync();
    }
    return persistActive();
  }
  const gap = Date.now() - a.seenAt;
  // Kısa kapanma (yenileme gibi) ve aralar: kapanmamış gibi sürer. Uzunsa seans kapandığı anda
  // bekletilir ve o sürenin sayılıp sayılmayacağı sorulur.
  const ask = a.kind === "work" && a.pausedAt === undefined && a.seenAt < a.endAt && gap > SESSION.awayMin * 60_000;
  sessionId = a.id;
  phase = a.kind;
  if (a.kind === "work") currentSubject = a.subject;
  openEnded = a.openEnded;
  phaseTotalMs = a.totalMs;
  awayMs = ask ? gap : 0;
  hypeMessage = a.kind === "work" ? hype.start(userName()) : "Mola zamanı. Kalk, su iç, gözlerini dinlendir.";
  view = "timer";
  render();
  timer.restore(ask ? { ...a, pausedAt: a.seenAt } : a); // süresi dolmuşsa hemen finishPhase çalışır
  if (!timer.running) return;
  render();
  updateRunningView(timer.remainingMs);
  persistActive();
  publishPresence();
  refreshTogether();
}

function saveCurrent(kind: Session["kind"], durationMs: number): void {
  awayMs = 0;
  if (durationMs >= 1000) storeSession(kind, durationMs); // yanlışlıkla basılanları kaydetme
  if (ownsActive) clearActive(); // önce kaydet, sonra kopyayı sil: arada kapanırsa kaybolmaz
}

function storeSession(kind: Session["kind"], durationMs: number): void {
  addSession({
    id: sessionId,
    kind,
    startedAt: timer.startTime,
    durationMs,
    subject: kind === "work" ? currentSubject : undefined,
    pauseCount: timer.pauseCount || undefined,
  });
  runSync(); // giriş yapılmışsa hemen buluta yükle
}

function notify(message: string): void {
  chime();
  toast(message);
  // Sekme arka plandaysa sistem bildirimi de gönder.
  if (document.hidden && "Notification" in window && Notification.permission === "granted") {
    new Notification("Gazzla", { body: tr(message) });
  }
}

// ---------- Akış ----------

function startPhase(kind: "work" | "break", minutes: number, open = false): void {
  presetMin = undefined; // asistanın ayarladığı süre bir kez kullanılır
  sessionId = crypto.randomUUID();
  awayMs = 0;
  openEnded = open;
  phase = kind;
  phaseTotalMs = minutes * 60_000;
  hypeMessage = kind === "work" ? hype.start(userName()) : "Mola zamanı. Kalk, su iç, gözlerini dinlendir.";
  render(); // önce ekranı çiz, sonra sayacı başlat (yoksa saat yazacak yer olmaz)
  timer.start(minutes);
  persistActive();
  publishPresence();
  refreshTogether();
}

/**
 * Kayıt eklenmeden önce çağrılır; döndürdüğü fonksiyon kayıttan sonra çağrılınca, bu kayıtla bir hedef
 * tuttuysa kutlar ve mesajını verir. Önem sırası: genel haftalık > proje haftalık > günlük.
 */
function watchGoals(subj: string | undefined): () => string | undefined {
  const subjGoal = subj ? subjectGoal(subj) : undefined;
  const today = todayWorkMinutes();
  const week = weekWorkMinutes();
  const subjWeek = subj ? weekWorkMinutes(subj) : 0;
  return () => {
    const weekMet = week < settings.weeklyGoalMin && weekWorkMinutes() >= settings.weeklyGoalMin;
    const subjMet = subjGoal !== undefined && subjWeek < subjGoal && weekWorkMinutes(subj) >= subjGoal;
    const dayMet = today < settings.dailyGoalMin && todayWorkMinutes() >= settings.dailyGoalMin;
    if (!weekMet && !subjMet && !dayMet) return undefined;
    setTimeout(confetti, 700); // hedef tuttuysa ekstra konfeti
    if (weekMet) setTimeout(confetti, 1400); // haftalık hedefte bir tur daha
    return weekMet ? hype.weekGoalMet(userName()) : subjMet ? hype.subjectGoalMet(userName(), subj!) : hype.goalMet(userName());
  };
}

/** Süre kendiliğinden dolduğunda. */
function finishPhase(): void {
  const kind = phase === "break" ? "break" : "work";
  const celebrate = watchGoals(kind === "work" ? currentSubject : undefined);
  saveCurrent(kind, timer.stop());
  if (authUser) clearPresence(authUser.id);

  if (kind === "work") {
    hypeMessage = celebrate() ?? hype.done(userName());
    notify(hypeMessage);
    confetti();
  } else {
    hypeMessage = hype.breakOver(userName());
    notify(hypeMessage);
  }
  openEnded = false;
  phase = "askNext";
  render();
}

/** Süre dolmadan elle bitirmek. Geçen kısım yine kaydedilir. */
function stopEarly(): void {
  if (openEnded) return finishPhase(); // süresiz seansta "Bitir" = seans tamam (konfeti, hedef mesajı)
  const kind = phase === "break" ? "break" : "work";
  saveCurrent(kind, timer.stop());
  if (authUser) clearPresence(authUser.id);
  hypeMessage = kind === "work" ? "Kaydedildi. Sırada ne var?" : "Ara erken bitti, iyi iş!";
  phase = "askNext";
  render();
}

/** Süreyi soracak mı, ayarlardaki sabit süreyi mi kullanacak? */
function askMinutes(kind: "work" | "break"): void {
  const def = kind === "work" ? settings.defaultWorkMin : settings.defaultBreakMin;
  if (settings.fixedDurations) {
    startPhase(kind, def);
    return;
  }
  const input = document.querySelector<HTMLInputElement>("#minutes");
  const minutes = Number(input?.value);
  if (!minutes || minutes <= 0) {
    toast("Geçerli bir süre gir (dakika).");
    return;
  }
  startPhase(kind, minutes);
}

/** "Uygulama kapalıyken çalıştın mı?" kartı. */
function awayHtml(): string {
  return `
    <section class="card away">
      <p>${t("Uygulama <b>{m}</b> kapalı kaldı. Bu arada çalışmaya devam ettin mi?", { m: formatMinutes(Math.round(awayMs / 60_000)) })}</p>
      <div class="row">
        <button id="away-yes" class="small primary">Evet, say</button>
        <button id="away-no" class="small ghost">Hayır, sayma</button>
      </div>
    </section>`;
}

function answerAway(count: boolean): void {
  awayMs = 0;
  if (count) timer.resumeCounting(); // planlanan süre bu arada dolduysa seans burada biter
  else timer.resume();
  if (!timer.running) return;
  persistActive();
  publishPresence();
  render();
}

// ---------- Ekran ----------

/** Sayaç çalışırken her tik'te sadece değişen yerleri güncelle. */
function updateRunningView(remainingMs: number): void {
  if (Date.now() - activeSavedAt > EVERY.activeSave) persistActive();
  const clock = document.querySelector("#clock");
  if (clock) clock.textContent = clockNow(remainingMs);

  const ring = document.querySelector<SVGCircleElement>("#ring-progress");
  if (ring && phaseTotalMs > 0) {
    // Süresizde halka her saat başı yeniden dolar.
    const done = openEnded
      ? ((phaseTotalMs - remainingMs) % 3_600_000) / 3_600_000
      : 1 - remainingMs / phaseTotalMs;
    ring.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - done));
  }

  // Çalışırken hedef çubuğu da canlı dolsun.
  if (phase === "work") {
    const elapsedMin = (phaseTotalMs - remainingMs) / 60000;
    updateGoalBars(elapsedMin);
  }
}

/** Hedefin dakikası ve şu ana kadar yapılan (kayıtlı) dakika. */
function goalInfo(kind: GoalKind): { goal: number; done: number } {
  if (kind === "daily") return { goal: settings.dailyGoalMin, done: todayWorkMinutes() };
  if (kind === "weekly") return { goal: settings.weeklyGoalMin, done: weekWorkMinutes() };
  // Ders hedefi: hedef yoksa (henüz koyulmamışsa) 0 döner, çağıran taraf bunu kontrol eder.
  return { goal: subjectGoal(focusSubject!) ?? 0, done: weekWorkMinutes(focusSubject) };
}

/** Ekranda hangi hedef satırları var: ders modunda ve dersin hedefi varsa üçüncü satır da. */
function visibleGoals(): GoalKind[] {
  const kinds: GoalKind[] = ["daily", "weekly"];
  if (focusSubject && subjectGoal(focusSubject) !== undefined) kinds.push("subject");
  return kinds;
}

/**
 * İki hedef çubuğunu da günceller.
 * extraMin: henüz kaydedilmemiş, şu an süren seansta geçen dakika (çalışırken canlı dolsun diye).
 */
function updateGoalBars(extraMin = 0): void {
  for (const kind of visibleGoals()) {
    const { goal, done } = goalInfo(kind);
    const minutes = done + extraMin;
    const fill = document.querySelector<HTMLElement>(`#goal-fill-${kind}`);
    const label = document.querySelector(`#goal-label-${kind}`);
    if (fill) fill.style.width = `${Math.min(100, (minutes / goal) * 100)}%`;
    // Günlük dakika olarak, haftalık saat+dakika olarak daha okunaklı.
    if (label) {
      label.textContent =
        kind === "daily"
          ? `${Math.floor(minutes)} / ${goal} dk`
          : `${formatMinutes(Math.floor(minutes))} / ${formatMinutes(goal)}`;
    }
  }
}

/** Üst çubuktaki sade çizgi ikonlar (renk yazı renginden gelir, emoji gibi sırıtmaz). */
const svgIcon = (body: string) =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
  menu: svgIcon('<path d="M4 7h16M4 12h16M4 17h10"/>'),
  chart: svgIcon('<path d="M5 20V11M12 20V5M19 20v-6"/>'),
  timer: svgIcon('<circle cx="12" cy="13" r="7"/><path d="M12 10v3l2 2M10 3h4"/>'),
  // Sol menü ikonları
  home: svgIcon('<path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"/>'),
  folder: svgIcon('<path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/>'),
  target: svgIcon('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>'),
  stats: svgIcon('<path d="M4 4v16h16"/><path d="M8 15v-3M12.5 15V8M17 15v-5"/>'),
  users: svgIcon('<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 19.5c.6-3.2 3.2-5 6.5-5s5.9 1.8 6.5 5"/><path d="M16 5.2a3.5 3.5 0 0 1 0 6.6M18 14.8c1.9.7 3.1 2.3 3.5 4.7"/>'),
  calendar: svgIcon('<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4M7.5 14h3M13.5 14h3M7.5 17.5h3"/>'),
  user: svgIcon('<circle cx="12" cy="8.5" r="4"/><path d="M4.5 20c.8-3.6 3.8-5.8 7.5-5.8s6.7 2.2 7.5 5.8"/>'),
  collapse: svgIcon('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9.5 4.5v15M15.5 10l-2 2 2 2"/>'),
  expand: svgIcon('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9.5 4.5v15M13.5 10l2 2-2 2"/>'),
  close: svgIcon('<path d="M6 6l12 12M18 6 6 18"/>'),
  phone: svgIcon('<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M12 7v7M9.2 11.5 12 14.3l2.8-2.8M10.5 18.5h3"/>'),
  sparkle: svgIcon('<path d="M12 3.5c.6 4.3 2.2 5.9 6.5 6.5-4.3.6-5.9 2.2-6.5 6.5-.6-4.3-2.2-5.9-6.5-6.5 4.3-.6 5.9-2.2 6.5-6.5z"/><path d="M18.5 15.5c.2 1.6.9 2.3 2.5 2.5-1.6.2-2.3.9-2.5 2.5-.2-1.6-.9-2.3-2.5-2.5 1.6-.2 2.3-.9 2.5-2.5z"/>'),
  // Satır içi küçük ikonlar (düğmeler, süre notu)
  bolt: svgIcon('<path d="M13 3 5 13.5h6L10.5 21 19 10h-6z"/>'),
  clock: svgIcon('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  check: svgIcon('<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.2 2.4 2.3 4.6-4.8"/>'),
  flame: svgIcon('<path d="M12 21c-3.6 0-6.5-2.6-6.5-6.2 0-3.4 2.6-5.3 3.6-8.3.4 1.6 1.2 2.6 2.3 3.2C11.6 6.6 13 4.4 15.6 3c-.5 2.6.5 4.4 1.7 6 .9 1.3 1.7 2.9 1.7 5 0 3.8-3.2 7-7 7z"/>'),
};
/** Yazının yanında duran küçük ikon (boyutu yazıya göre, CSS'te .ico). */
const ico = (svg: string) => `<span class="ico">${svg}</span>`;

function headerHtml(): string {
  const streak = currentStreak(settings.dailyGoalMin);
  return `
    <header>
      <div class="header-left">
        <button id="open-menu" class="icon round" title="Menü" aria-label="Menü">${ICONS.menu}</button>
        <img class="logo-mark" src="/logo.svg" alt="" /><h1 class="logo">Gazzla</h1>
      </div>
      <div class="header-right">
        <div class="streak ${streak > 0 ? "on" : ""}" title="Üst üste hedef tutturduğun gün sayısı">
          🔥 ${streak} gün
        </div>
        <button id="toggle-view" class="icon round" title="${view === "timer" ? "İstatistikler" : "Zamanlayıcı"}"
          aria-label="${view === "timer" ? "İstatistikler" : "Zamanlayıcı"}">
          ${view === "timer" ? ICONS.chart : ICONS.timer}
        </button>
      </div>
    </header>`;
}

/** Tek bir hedef satırı: başlık, sağda "x / y" (ya da düzenleme kutusu), altında çubuk. */
function goalRowHtml(kind: GoalKind): string {
  const { goal, done } = goalInfo(kind);
  const met = done >= goal;
  const title =
    kind === "daily"
      ? "Günlük hedef"
      : kind === "weekly"
        ? "Haftalık hedef"
        : `${userText(focusSubject!)} ${t("· haftalık")}`;
  const canEdit = phase === "idle" || phase === "askNext";
  // Etiket metnini updateGoalBars() dolduruyor; burada boş bırakıyoruz.
  const control =
    editingGoal === kind
      ? `<span class="goal-edit">
           <input id="goal-input" type="number" min="1" value="${goal || GOALS.projectDefaultMin}" /> dk
           <button id="goal-save" class="small">Kaydet</button>
           ${kind === "subject" ? `<button id="goal-remove" class="small ghost" title="Bu projenin hedefini kaldır">Kaldır</button>` : ""}
         </span>`
      : `<span id="goal-label-${kind}"></span>
         ${canEdit ? `<button class="icon goal-edit-btn" data-goal="${kind}" title="Hedefi değiştir">✎</button>` : ""}`;

  return `
    <div class="goal-row ${met ? "met" : ""} ${kind === "subject" ? "subject-goal" : ""}">
      <div class="goal-top">
        <span>${title} ${met ? "✅" : ""}</span>
        <span class="goal-right">${control}</span>
      </div>
      <div class="bar"><div id="goal-fill-${kind}" class="fill"></div></div>
    </div>`;
}

function goalHtml(): string {
  // Ders modunda: dersin hedefi varsa (ya da şu an koyuluyorsa) satırını göster,
  // yoksa sadece "hedef koy" butonu. Hedef koymak zorunlu değil.
  let subjectPart = "";
  if (focusSubject) {
    const hasGoal = subjectGoal(focusSubject) !== undefined;
    const canEdit = phase === "idle" || phase === "askNext";
    if (hasGoal || editingGoal === "subject") subjectPart = goalRowHtml("subject");
    else if (canEdit)
      subjectPart = `<button class="small ghost goal-edit-btn add-goal" data-goal="subject">
                       ${t("+ {p} için haftalık hedef koy", { p: escapeHtml(focusSubject) })}
                     </button>`;
  }
  return `
    <section class="card goal">
      ${goalRowHtml("daily")}
      ${goalRowHtml("weekly")}
      ${subjectPart}
      <button class="goal-more" data-open-goals>Tüm hedefler →</button>
    </section>`;
}

function ringHtml(
  centerTop: string,
  centerBottom: string,
  kind: "work" | "break" | "idle",
  paused = false,
): string {
  return `
    <div class="ring-wrap ${kind} ${paused ? "paused" : ""}">
      <svg viewBox="0 0 240 240" class="ring">
        <defs>
          <linearGradient id="grad-work" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#7dd3fc" />
            <stop offset="50%" stop-color="#6366f1" />
            <stop offset="100%" stop-color="#ff7a18" />
          </linearGradient>
          <linearGradient id="grad-break" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#10b981" />
            <stop offset="100%" stop-color="#60a5fa" />
          </linearGradient>
        </defs>
        <circle cx="120" cy="120" r="110" class="ring-track" />
        <circle cx="120" cy="120" r="110" id="ring-progress" class="ring-progress"
          stroke-dasharray="${RING_CIRCUMFERENCE}"
          stroke-dashoffset="${RING_CIRCUMFERENCE}" />
      </svg>
      <div class="ring-center">
        <div id="clock" class="clock">${centerTop}</div>
        <div class="ring-sub">${paused ? "⏸ Duraklatıldı" : centerBottom}</div>
      </div>
    </div>`;
}

/** Bilgisayarda sağ sütun: bugünün özeti (telefonda gizli; orada hedef kartı yetiyor). */
function todaySideHtml(): string {
  return `
    <section class="card totals desk-only">
      <div><span class="muted">Bugün</span><strong>${formatMinutes(Math.floor(todayWorkMinutes()))}</strong></div>
      <div><span class="muted">Bu hafta</span><strong>${formatMinutes(Math.floor(weekWorkMinutes()))}</strong></div>
      <div><span class="muted">Seri</span><strong>${currentStreak(settings.dailyGoalMin)} gün</strong></div>
    </section>`;
}

/** Bilgisayarda sağ sütun: şu an aktif arkadaşlar. İçini updateTogetherLine() dolduruyor. */
function sideFriendsHtml(): string {
  if (!authUser) return "";
  return `
    <section class="card desk-only">
      <div class="card-title">Arkadaşlar şu an</div>
      <ul id="side-friends" class="side-friends"></ul>
    </section>`;
}

function render(): void {
  clearInterval(hypeInterval);
  const running = phase === "work" || phase === "break";
  // CSS bilgisayar görünümünde her sayfayı farklı diziyor (#app[data-view=...]).
  app.dataset.view = view;

  if (view === "stats") {
    renderStats();
  } else if (view === "goals") {
    renderGoals();
  } else if (view === "subjects") {
    renderSubjects();
  } else if (view === "account") {
    renderAccount();
  } else if (view === "friends") {
    renderFriends();
  } else if (view === "timetable") {
    renderTimetable(timetableCtx);
  } else if (view === "assistant") {
    renderAssistant(assistantCtx);
  } else if (running) {
    const subtitle =
      (phase === "work" ? subjectText(currentSubject) : "Ara") + (openEnded ? ` ${t("· süresiz")}` : "");
    // .tl = iki sütunlu düzen (bilgisayarda). Telefonda sütunlar yok sayılır (display: contents),
    // kutular CSS'teki "order" ile eski sırasına (hedef kartı en üstte) dizilir.
    app.innerHTML = `
      ${headerHtml()}
      <div class="tl">
        <div class="tl-main">
          ${ringHtml(clockNow(timer.remainingMs), subtitle, phase as "work" | "break", timer.paused)}
          <p id="hype" class="hype">${escapeHtml(
            awayMs ? "Seansın kaldığı yerden duruyor." : timer.paused ? "Duraklatıldı. İşini hallet, hemen dön!" : hypeMessage,
          )}</p>
          ${awayMs ? awayHtml() : ""}
          <p id="together" class="together"></p>
          <div class="row">
            ${
              awayMs
                ? ""
                : timer.paused
                ? `<button id="resume" class="primary">Devam et ▶</button>`
                : `<button id="pause" class="secondary">Duraklat ⏸</button>`
            }
            <button id="stop" class="secondary">${openEnded ? "Bitir ✓" : "Bitir"}</button>
          </div>
          ${awayMs ? "" : `<p class="key-hint desk-only">Boşluk tuşu: ${timer.paused ? "devam et" : "duraklat"}</p>`}
        </div>
        <aside class="tl-side">
          ${goalHtml()}
          ${sideFriendsHtml()}
        </aside>
      </div>`;
    document.querySelector("#stop")!.addEventListener("click", stopEarly);
    document.querySelector("#pause")?.addEventListener("click", () => {
      timer.pause();
      persistActive();
      publishPresence();
      render();
    });
    document.querySelector("#resume")?.addEventListener("click", () => {
      timer.resume();
      persistActive();
      publishPresence();
      render();
    });
    document.querySelector("#away-yes")?.addEventListener("click", () => answerAway(true));
    document.querySelector("#away-no")?.addEventListener("click", () => answerAway(false));

    // Çalışırken her dakika yeni bir gaz mesajı (duraklatılmışken değil).
    if (phase === "work" && !timer.paused) {
      hypeInterval = window.setInterval(() => {
        const el = document.querySelector("#hype");
        if (el) el.textContent = hype.working(userName());
      }, EVERY.hype);
    }
  } else {
    const askingNext = phase === "askNext";
    app.innerHTML = `
      ${headerHtml()}
      <div class="tl">
        <div class="tl-main">
          ${ringHtml(
            settings.fixedDurations ? formatTime(settings.defaultWorkMin * 60_000) : "Hazır",
            askingNext ? "Sırada ne var?" : "Bir seans başlat",
            "idle",
          )}
          <p class="hype">${escapeHtml(hypeMessage)}</p>
          <p id="together" class="together"></p>
          ${nowBlockHtml(focusSubject, authUser?.id)}
          <section class="card form setup">
            ${settings.fixedDurations ? "" : durationHtml()}
            ${focusSubject ? lockedSubjectHtml() : subjectPickerHtml()}
          </section>
          <div class="row">
            <button id="work" class="primary">Gazzla ${ico(ICONS.bolt)}</button>
            ${askingNext ? `<button id="break" class="secondary">Ara ver ☕</button>` : ""}
          </div>
          ${settings.fixedDurations ? openStartHtml() : ""}
          <button type="button" id="manual-add" class="link-btn">+ Elle süre ekle</button>
          <p class="key-hint desk-only">Boşluk tuşu: başlat</p>
        </div>
        <aside class="tl-side">
          ${goalHtml()}
          ${focusSubject ? "" : todaySideHtml()}
          ${sideFriendsHtml()}
          ${focusSubject ? `<div class="tl-stats">${subjectStatsHtml(focusSubject)}</div>` : ""}
        </aside>
      </div>`;

    document.querySelector("#new-project")?.addEventListener("click", openNewProjectModal);
    document.querySelector("#manual-add")!.addEventListener("click", () => openManualModal(focusSubject ?? currentSubject));
    document.querySelectorAll<HTMLButtonElement>(".chip[data-subject]").forEach((chip) =>
      chip.addEventListener("click", () => {
        currentSubject = chip.dataset.subject || undefined; // "" = genel çalışma
        // Ekranı baştan çizmiyoruz (yoksa yazdığın süre silinir), sadece seçimi değiştiriyoruz.
        document
          .querySelectorAll(".chip[data-subject]")
          .forEach((c) => c.classList.toggle("selected", c === chip));
      }),
    );
    const pickSubject = () => {
      if (focusSubject) {
        currentSubject = focusSubject; // ders modunda seans her zaman o derse yazılır
      } else {
        settings.lastSubject = currentSubject; // ana ekranda seçim hatırlansın
        saveSettings(settings);
      }
    };
    document.querySelector("#work")!.addEventListener("click", () => {
      pickSubject();
      askMinutes("work");
    });
    document.querySelector("#open-work")?.addEventListener("click", () => {
      pickSubject();
      startPhase("work", SESSION.openMax, true);
    });
    document.querySelector("#break")?.addEventListener("click", () => askMinutes("break"));
    // "Programda şimdi" kartı: bloğun projesini seç ve hemen başlat.
    document.querySelector<HTMLButtonElement>("#start-block")?.addEventListener("click", (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      const subj = btn.dataset.subject || undefined;
      currentSubject = subj && loadSubjects().includes(subj) ? subj : undefined;
      if (!focusSubject) {
        settings.lastSubject = currentSubject;
        saveSettings(settings);
      }
      startPhase("work", Number(btn.dataset.min));
    });
    bindDuration();
  }

  document.querySelector("#toggle-view")!.addEventListener("click", () => {
    view = view === "timer" ? "stats" : "timer";
    render();
  });
  document.querySelector("#open-menu")!.addEventListener("click", () => {
    menuOpen = true;
    renderMenu();
  });
  bindGoalEditing();
  updateGoalBars();
  updateTogetherLine();
  // Sayaç çalışıyorsa (ya da duraklatılmışsa) halkayı ve saati hemen doğru göster.
  if (running && view === "timer") updateRunningView(timer.remainingMs);
  // Bilgisayarda menü hep açık; hangi sayfadaysak o vurgulansın diye onu da yeniden çiz.
  if (isDesktop()) renderMenu();
}

/** Projeler tıklanabilir "chip" olarak; sonda yeni proje penceresini açan "+ Proje" butonu. */
function subjectPickerHtml(): string {
  const subjects = loadSubjects();
  // Seçili ders listeden silindiyse seçimi "Genel"e döndür.
  if (currentSubject && !subjects.includes(currentSubject)) currentSubject = undefined;

  const chip = (value: string, label: string) => {
    const selected = (currentSubject ?? "") === value;
    const dot = value
      ? `<i class="chip-dot" style="--c:${projectColor(value)}"></i>`
      : `<i class="chip-dot general"></i>`;
    return `<button class="chip ${selected ? "selected" : ""}" data-subject="${escapeHtml(value)}">${dot}${value ? userText(label) : label}</button>`;
  };

  return `
    <div class="subject-picker setup-block">
      <div class="setup-head">
        <span class="setup-kicker">Proje</span>
        <span class="setup-title">Ne için çalışıyorsun?</span>
        <span class="setup-opt">isteğe bağlı</span>
      </div>
      <div class="chips">
        ${chip("", "Genel")}
        ${subjects.map((s) => chip(s, s)).join("")}
        <button id="new-project" class="chip add" title="Yeni proje ekle">＋ Yeni proje</button>
      </div>
    </div>`;
}

// ---------- Süre seçimi ----------

/** Süre kutusu: büyük sayı, − / + düğmeleri, hazır süreler ve altta teşvik satırı. */
function durationHtml(): string {
  const presets = SESSION.presets.map(
    (p) => `<button type="button" class="preset" data-min="${p.min}"><b>${p.min}</b><small>${p.label}</small></button>`,
  ).join("");
  return `
    <div class="setup-block">
      <div class="setup-head">
        <span class="setup-kicker">Süre</span>
        <span class="setup-title">Ne kadar odaklanacaksın?</span>
      </div>
      <div class="stepper">
        <button type="button" class="step" data-step="-${SESSION.step}" aria-label="${t("{n} dakika azalt", { n: SESSION.step })}">−</button>
        <label class="stepper-value">
          <input id="minutes" type="number" min="${SESSION.min}" max="${SESSION.max}" inputmode="numeric"
                 value="${presetMin ?? settings.defaultWorkMin}" aria-label="Süre (dakika)" />
          <span>dakika</span>
        </label>
        <button type="button" class="step" data-step="${SESSION.step}" aria-label="${t("{n} dakika artır", { n: SESSION.step })}">+</button>
      </div>
      <div class="presets">${presets}</div>
      <p id="duration-hint" class="duration-hint"></p>
      ${openStartHtml()}
    </div>`;
}

/** "Süresiz başla" düğmesi: süre seçmeden başlar, kullanıcı bitirince geçen süre kaydedilir. */
function openStartHtml(): string {
  return `
    <div class="open-or"><span>ya da</span></div>
    <button type="button" id="open-work" class="open-start" title="Süre seçmeden başla; bitirince ne kadar çalıştıysan o kaydedilir">
      <span class="ico">${ICONS.timer}</span>
      <span>Süresiz başla</span>
      <span class="open-arrow">→</span>
    </button>`;
}

/** Süreye göre: seçili hazır süre, bitiş saati, hedefe katkı, düğmedeki yazı. */
function updateDurationUi(): void {
  const input = document.querySelector<HTMLInputElement>("#minutes");
  if (!input) return;
  const min = Math.max(0, Math.round(Number(input.value) || 0));
  document
    .querySelectorAll<HTMLButtonElement>(".preset")
    .forEach((b) => b.classList.toggle("selected", Number(b.dataset.min) === min));

  const work = document.querySelector<HTMLButtonElement>("#work");
  if (work) work.innerHTML = `${min > 0 ? `Gazzla · ${min} dk` : "Gazzla"} ${ico(ICONS.bolt)}`;

  const hint = document.querySelector<HTMLElement>("#duration-hint");
  if (!hint) return;
  if (min <= 0) {
    hint.innerHTML = `<span class="muted">Bir süre seç, gerisi sende.</span>`;
    return;
  }
  const end = new Date(Date.now() + min * 60_000);
  const endText = `${String(end.getHours()).padStart(2, "0")}:${String(end.getMinutes()).padStart(2, "0")}`;
  const { goal, done } = goalInfo("daily");
  let goalText = "";
  if (goal > 0) {
    if (done >= goal) goalText = `${ico(ICONS.flame)} Günlük hedef zaten cepte, bu seans bonus`;
    else if (done + min >= goal) goalText = `${ico(ICONS.check)} Bu seansla günlük hedefin tamam`;
    else goalText = t("Bitince günlük hedefin <b>%{p}</b>'i dolacak", { p: Math.round(((done + min) / goal) * 100) });
  }
  hint.innerHTML = `<span>${ico(ICONS.clock)} ${t("<b>{time}</b>'de bitiyor", { time: endText })}</span>${goalText ? `<span>${goalText}</span>` : ""}`;
}

function bindDuration(): void {
  const input = document.querySelector<HTMLInputElement>("#minutes");
  if (!input) {
    return;
  }
  input.addEventListener("input", updateDurationUi);
  document.querySelectorAll<HTMLButtonElement>(".step").forEach((b) =>
    b.addEventListener("click", () => {
      const cur = Number(input.value) || 0;
      const next = Math.min(SESSION.max, Math.max(SESSION.step, Math.round((cur + Number(b.dataset.step)) / SESSION.step) * SESSION.step));
      input.value = String(next);
      updateDurationUi();
    }),
  );
  document.querySelectorAll<HTMLButtonElement>(".preset").forEach((b) =>
    b.addEventListener("click", () => {
      input.value = b.dataset.min!;
      updateDurationUi();
    }),
  );
  updateDurationUi();
}

/** Ders modunda seçici yerine: ders sabit, değiştirmek için menü. */
function lockedSubjectHtml(): string {
  return `
    <div class="locked-subject">
      <span class="muted">Proje</span>
      <strong>${userText(focusSubject!)}</strong>
      <span class="muted small-note">Değiştirmek için ☰ menü</span>
    </div>`;
}

/** Ders modunda en altta: bu dersin bugün / hafta / toplam süresi ve son 7 günü. */
function subjectStatsHtml(name: string): string {
  const row = statsBySubject().find((r) => r.subject === name);
  const today = row?.todayMin ?? 0;
  const week = row?.weekMin ?? 0;
  const total = row?.totalMin ?? 0;
  return `
    <section class="card totals">
      <div><span class="muted">Bugün</span><strong>${formatMinutes(today)}</strong></div>
      <div><span class="muted">Bu hafta</span><strong>${formatMinutes(week)}</strong></div>
      <div><span class="muted">Toplam</span><strong>${formatMinutes(total)}</strong></div>
    </section>
    <section class="card">
      <div class="card-title">${userText(name)} ${t("· son 7 gün")} <span class="muted">(${t("dk")})</span></div>
      ${daysChartHtml(lastSevenDays(name))}
    </section>`;
}

// ---------- "+ Proje" penceresi ----------
// Ortada açılan küçük pencere (modal): yeni projenin adını sorar.
// Eklenen proje hemen seçilir; menüde ve istatistiklerde de görünür.

const modalRoot = document.createElement("div");
document.body.append(modalRoot);

/** Gazzla açık değilken yapılmış çalışmayı elle ekleme penceresi (proje, gün, süre). */
function openManualModal(subject: string | undefined): void {
  const today = dayKey(new Date());
  const option = (name: string) =>
    `<option value="${escapeHtml(name)}" data-no-i18n ${name === subject ? "selected" : ""}>${escapeHtml(name)}</option>`;
  modalRoot.innerHTML = `
    <div class="modal-backdrop">
      <form class="modal card manual" id="manual-form" novalidate>
        <div class="card-title">Elle süre ekle</div>
        <p class="muted small-note">Gazzla kapalıyken çalıştıysan süreni buraya yaz; hedeflerine ve istatistiğine sayılır.</p>
        <label>Proje <select id="manual-subject"><option value="">${GENERAL}</option>${loadSubjects().map(option).join("")}</select></label>
        <label>Gün <input id="manual-day" type="date" max="${today}" value="${today}" /></label>
        <div class="manual-time">
          <label>Saat <input id="manual-h" type="number" min="0" max="23" inputmode="numeric" placeholder="0" /></label>
          <label>Dakika <input id="manual-m" type="number" min="0" max="999" inputmode="numeric" placeholder="0" /></label>
        </div>
        <p class="muted small-note" id="manual-info"></p>
        <div class="row">
          <button type="button" class="secondary" id="manual-cancel">Vazgeç</button>
          <button type="submit" class="primary">Kaydet</button>
        </div>
      </form>
    </div>`;
  const el = <T extends HTMLElement>(sel: string) => modalRoot.querySelector<T>(sel)!;
  const form = el<HTMLFormElement>("#manual-form");
  const info = el("#manual-info");
  const num = (sel: string) => Math.max(0, Math.round(Number(el<HTMLInputElement>(sel).value) || 0));
  const minutes = () => num("#manual-h") * 60 + num("#manual-m");
  const day = () => el<HTMLInputElement>("#manual-day").value;
  let savedId: string | undefined;
  const close = () => {
    modalRoot.innerHTML = "";
    if (savedId) render();
  };

  const showInfo = () => {
    info.classList.remove("error");
    const before = Math.floor(workMinutesOn(day()));
    info.innerHTML =
      day() && minutes()
        ? t("O günün toplamı: {a} → <b>{b}</b>", { a: formatMinutes(before), b: formatMinutes(before + minutes()) })
        : "";
  };
  form.addEventListener("input", showInfo);
  el("#manual-cancel").addEventListener("click", close);
  el(".modal-backdrop").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) close();
  });
  form.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const min = minutes();
    const fail = (msg: string) => {
      info.textContent = msg;
      info.classList.add("error");
    };
    if (!day() || day() > today) return fail("Bugün ya da geçmiş bir gün seç.");
    if (min < 1) return fail("Kaç saat ya da dakika çalıştığını yaz.");
    const now = Date.now();
    const midnight = new Date(`${today}T00:00`).getTime();
    // Bir güne sığmayan süre yazım hatasıdır (bugün için: gece yarısından beri geçen süre).
    const dayLimit = day() === today ? (now - midnight) / 60_000 : 24 * 60;
    if (min > dayLimit || workMinutesOn(day()) + min > 24 * 60) return fail("Bu süre o güne sığmıyor. Saati ve dakikayı kontrol et.");

    const durationMs = min * 60_000;
    const subj = findSubject(el<HTMLSelectElement>("#manual-subject").value);
    const celebrate = watchGoals(subj);
    savedId = crypto.randomUUID();
    // Bugünse "az önce bitti" sayılır, geçmiş günde öğlen başlamış gibi yazılır: önemli olan gün ve süre.
    const startedAt = day() === today ? now - durationMs : new Date(`${day()}T12:00`).getTime();
    addSession({ id: savedId, kind: "work", startedAt, durationMs, subject: subj });
    runSync();
    const message = celebrate();
    if (message) notify(message);

    form.innerHTML = `
      <div class="card-title">Eklendi ✅</div>
      <p>${t("{p}: <b>{m}</b>", { p: subjectText(subj) === GENERAL ? t(GENERAL) : userText(subj!), m: formatMinutes(min) })}</p>
      <div class="row">
        <button type="button" class="secondary" id="manual-undo">Geri al</button>
        <button type="button" class="primary" id="manual-ok">Tamam</button>
      </div>`;
    el("#manual-ok").addEventListener("click", close);
    el("#manual-ok").focus();
    el("#manual-undo").addEventListener("click", () => {
      cancelSession(savedId!);
      runSync();
      close();
      toast("Geri alındı.");
    });
  });
  el<HTMLInputElement>("#manual-h").focus();
}

function openNewProjectModal(): void {
  modalRoot.innerHTML = `
    <div class="modal-backdrop">
      <form class="modal card" id="new-project-form">
        <div class="card-title">Yeni proje</div>
        <input id="new-project-name" type="text" placeholder="Örn. Analysis I" maxlength="${LENGTH.project}" autocomplete="off" />
        <div class="row">
          <button type="button" class="secondary" id="new-project-cancel">Vazgeç</button>
          <button type="submit" class="primary">Ekle</button>
        </div>
      </form>
    </div>`;
  const input = modalRoot.querySelector<HTMLInputElement>("#new-project-name")!;
  input.focus();

  const close = () => (modalRoot.innerHTML = "");
  modalRoot.querySelector("#new-project-cancel")!.addEventListener("click", close);
  // Pencerenin dışına (karartılmış alana) tıklayınca kapansın; pencerenin içine tıklayınca değil.
  modalRoot.querySelector(".modal-backdrop")!.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) close();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });

  // <form> olduğu için Enter'a basmak da "Ekle" gibi çalışır.
  modalRoot.querySelector("#new-project-form")!.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) {
      input.focus();
      return;
    }
    if (!addSubject(name)) {
      toast(`"${name}" zaten listede.`);
      input.select();
      return;
    }
    runSync(); // giriş yapılmışsa hesaba da yükle
    close();
    currentSubject = name; // yeni proje hemen seçili olsun
    // render() ekranı baştan çizer; yazılmış süre kaybolmasın diye saklayıp geri koyuyoruz.
    const minutes = document.querySelector<HTMLInputElement>("#minutes")?.value;
    render();
    const minutesInput = document.querySelector<HTMLInputElement>("#minutes");
    if (minutesInput && minutes) minutesInput.value = minutes;
    updateDurationUi();
    toast(`${name} eklendi. Gazzla!`);
  });
}

// ---------- Sol menü ----------
// Menü #app'in dışında, ayrı bir kutuda çiziliyor. Böylece render() ana ekranı baştan çizse bile
// menü kapanmıyor, menüyü açıp kapamak da ana ekranı (ve yazdığın süreyi) bozmuyor.

const menuRoot = document.createElement("div");
document.body.append(menuRoot);

// Bilgisayar görünümü: ekran en az 900 piksel genişse menü solda sabit durur (CSS'teki sınırla aynı).
// C++'taki gibi düşün: bu bir "if (genişlik >= 900)"; pencere boyutu değişince sonuç da değişir.
const desktopQuery = window.matchMedia("(min-width: 900px)");
const isDesktop = () => desktopQuery.matches;

// Program sayfasına (timetableView.ts) verdiğimiz ortak şeyler.
const timetableCtx: TimetableCtx = {
  app,
  modalRoot,
  headerHtml,
  pageHeadHtml,
  rerender: () => render(),
  changed: () => runSync(),
  isDesktop,
  userId: () => authUser?.id,
  fetchWeek: (offset, force) => {
    if (authUser) fetchExternal(authUser.id, offset, force);
  },
  syncGoogle: () => syncGoogle(),
};
/**
 * Gazzla AI'nin "seans_ayarla" aracı: zamanlayıcının süresini ve projesini ayarlar, istenirse hemen başlatır.
 * Proje adı listede yoksa genel çalışma olur (yeni proje açmaz).
 */
function aiSetupSession(minutes: number, project: string | undefined, start: boolean): { ok: boolean; text: string } {
  if (phase === "work" || phase === "break") return { ok: false, text: "Şu an bir seans sürüyor; bitince ayarlayabilirim." };
  const min = Math.min(SESSION.max, Math.max(SESSION.min, Math.round(minutes)));
  const subj = findSubject(project);
  focusSubject = undefined;
  currentSubject = subj;
  settings.lastSubject = subj;
  saveSettings(settings);
  const label = `${formatMinutes(min)} · ${subj ?? t(GENERAL)}`;
  const note = project?.trim() && !subj ? ` ${t("(\"{p}\" adında proje yok, genel çalışma olarak ayarladım.)", { p: project })}` : "";
  if (start) {
    view = "timer";
    startPhase("work", min);
    return { ok: true, text: `${t("Seans başladı: {x}.", { x: label })}${note}` };
  }
  presetMin = min;
  return { ok: true, text: `${t("Zamanlayıcı hazır: {x}.", { x: label })}${note}` };
}

// Gazzla AI sayfasına (assistant.ts) verdiğimiz ortak şeyler.
const assistantCtx: AssistantCtx = {
  app,
  headerHtml,
  pageHeadHtml,
  rerender: () => render(),
  changed: () => runSync(),
  openTimetable: () => {
    view = "timetable";
    render();
  },
  openTimer: () => {
    focusSubject = undefined;
    view = "timer";
    render();
  },
  setupSession: aiSetupSession,
  signedIn: () => authUser !== null,
  openAccount: () => {
    view = "account";
    render();
  },
  contextText: assistantContext,
};

/** Asistanın bilmesi gereken veriler, düz metin. Yalnız kullanıcı soru sorunca gönderilir. */
function assistantContext(): string {
  const now = new Date();
  const fmt = (m: number) => formatMinutes(Math.floor(m));
  const lines = [
    `Şu an: ${now.toLocaleString(PROMPT_LOCALE, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}`,
    userName() ? `Kullanıcının adı: ${userName()}` : "",
    `Bugün çalışılan: ${fmt(todayWorkMinutes())} (günlük hedef: ${settings.dailyGoalMin > 0 ? fmt(settings.dailyGoalMin) : "yok"})`,
    `Bu hafta (pazartesiden beri) çalışılan: ${fmt(weekWorkMinutes())} (haftalık hedef: ${settings.weeklyGoalMin > 0 ? fmt(settings.weeklyGoalMin) : "yok"})`,
    `Seri: üst üste ${currentStreak(settings.dailyGoalMin)} gün günlük hedef tutturuldu`,
  ];
  const subjects = loadSubjects();
  lines.push(subjects.length ? "Projeler (bu haftaki süre / haftalık hedef):" : "Henüz proje yok.");
  for (const name of subjects) {
    const goal = subjectGoal(name);
    lines.push(`- ${name}: ${fmt(weekWorkMinutes(name))}${goal !== undefined ? ` / ${fmt(goal)}` : " (hedef yok)"}`);
  }
  const today = blocksOn(now);
  lines.push(today.length ? "Bugünkü program:" : "Bugün programda blok yok.");
  for (const b of today)
    lines.push(`- ${clockText(b.start)}–${clockText(b.end)} ${b.kind === "fixed" ? `${b.title ?? "Etkinlik"} (sabit etkinlik)` : `${b.subject ?? GENERAL} çalışması`}`);
  const days = lastSevenDays();
  lines.push(`Son 7 gün: ${days.map((d) => `${d.label} ${fmt(d.minutes)}`).join(", ")}`);
  return lines.filter(Boolean).join("\n");
}

desktopQuery.addEventListener("change", () => {
  menuOpen = false;
  renderMenu();
  render();
});

function renderMenu(): void {
  const docked = isDesktop();
  if (!menuOpen && !docked) {
    menuRoot.innerHTML = "";
    return;
  }
  // Seans sürerken ders değiştirmek kaydı karıştırır, o yüzden ders geçişleri kilitli.
  const running = phase === "work" || phase === "break";
  const lock = running ? "disabled" : "";
  const subjects = loadSubjects();
  // Daraltma yalnız bilgisayarda: telefonda menü zaten açılıp kapanan bir çekmece.
  const collapsed = docked && menuCollapsed;
  document.body.classList.toggle("menu-collapsed", collapsed);

  // Tek bir menü satırı: solda ikon, sağda başlık (+ altında küçük not).
  // Daraltılmışken yazılar gizlenir; adı üstüne gelince "title" ipucuyla görünür.
  // C++'taki gibi düşün: aynı kalıbı her satır için tekrar yazmamak için küçük bir yardımcı fonksiyon.
  const item = (opts: {
    attrs: string;
    active: boolean;
    icon: string;
    label: string;
    note?: string;
    badge?: number;
    disabled?: boolean;
  }) => `
    <button class="menu-item ${opts.active ? "active" : ""}" ${opts.attrs} ${opts.disabled ? "disabled" : ""}
      ${collapsed ? `title="${opts.label}"` : ""} aria-label="${opts.label}">
      <span class="mi-icon">${opts.icon}${opts.badge ? `<span class="mi-badge">${opts.badge}</span>` : ""}</span>
      <span class="mi-text">
        <span class="mi-label">${opts.label}</span>
        ${opts.note ? `<span class="muted small-note">${opts.note}</span>` : ""}
      </span>
    </button>`;

  const subjectItems = subjects.length
    ? subjects
        .map((name) => {
          const goal = subjectGoal(name);
          const week = weekWorkMinutes(name);
          const info = goal !== undefined
            ? `${formatMinutes(Math.floor(week))} / ${formatMinutes(goal)}${week >= goal ? " ✅" : ""}`
            : t("{m} bu hafta", { m: formatMinutes(Math.floor(week)) });
          const safe = escapeHtml(name);
          return item({
            attrs: `data-subject="${safe}" data-no-i18n`, // proje adı çevrilmesin
            active: focusSubject === name && view === "timer",
            icon: `<span class="mi-letter">${escapeHtml([...name.trim()][0]?.toLocaleUpperCase(LOCALE) ?? "?")}</span>`,
            label: safe,
            note: info,
            disabled: running,
          });
        })
        .join("")
    : `<p class="muted small-note menu-empty">Henüz proje yok.</p>`;

  const toggleBtn = docked
    ? `<button class="icon round menu-toggle" title="${collapsed ? "Menüyü aç" : "Menüyü daralt"}"
        aria-label="${collapsed ? "Menüyü aç" : "Menüyü daralt"}">${collapsed ? ICONS.expand : ICONS.collapse}</button>`
    : `<button class="icon round menu-close" title="Kapat" aria-label="Kapat">${ICONS.close}</button>`;

  menuRoot.innerHTML = `
    ${docked ? "" : `<div class="menu-backdrop"></div>`}
    <nav class="menu ${docked ? "docked" : ""} ${collapsed ? "collapsed" : ""}">
      <div class="menu-head">
        <span class="menu-brand"><img class="logo-mark small" src="/logo.svg" alt="" /><span class="logo small-logo">Gazzla</span></span>
        ${toggleBtn}
      </div>
      ${item({ attrs: 'data-go="home"', active: !focusSubject && view === "timer", icon: ICONS.home, label: "Ana ekran", disabled: running })}
      <div class="menu-section"><span>Projeler</span></div>
      ${subjectItems}
      ${running ? `<p class="muted small-note menu-empty">Seans sürerken proje değiştirilemez.</p>` : ""}
      <div class="menu-section"></div>
      ${item({ attrs: 'data-go="subjects"', active: view === "subjects", icon: ICONS.folder, label: "Projeleri yönet", disabled: running })}
      ${item({ attrs: 'data-go="timetable"', active: view === "timetable", icon: ICONS.calendar, label: "Program" })}
      ${item({ attrs: 'data-go="goals"', active: view === "goals", icon: ICONS.target, label: "Hedefler" })}
      ${item({ attrs: 'data-go="stats"', active: view === "stats", icon: ICONS.stats, label: "İstatistikler" })}
      ${item({ attrs: 'data-go="assistant"', active: view === "assistant", icon: ICONS.sparkle, label: "Gazzla AI" })}
      ${item({
        attrs: 'data-go="friends"',
        active: view === "friends",
        icon: ICONS.users,
        label: "Arkadaşlar",
        note: activeFriends.length ? `<span class="live-dot"></span>${activeFriends.length} kişi şu an aktif` : undefined,
        badge: friendsData?.incoming.length,
      })}
      ${item({
        attrs: 'data-go="account"',
        active: view === "account",
        icon: ICONS.user,
        label: "Hesap",
        note: authUser ? escapeHtml(authUser.email) : "Giriş yapılmadı",
      })}
      ${canOfferInstall() ? item({ attrs: "data-install", active: false, icon: ICONS.phone, label: "Telefona yükle", note: "Uygulama gibi aç" }) : ""}
    </nav>`;

  menuRoot.querySelector(".menu-toggle")?.addEventListener("click", () => {
    menuCollapsed = !menuCollapsed;
    try {
      localStorage.setItem(KEYS.menuCollapsed, menuCollapsed ? "1" : "0");
    } catch {
      /* gizli pencerede kaydedilemezse sorun değil */
    }
    renderMenu();
  });

  const close = () => {
    menuOpen = false;
    renderMenu();
  };
  menuRoot.querySelector(".menu-backdrop")?.addEventListener("click", close);
  menuRoot.querySelector(".menu-close")?.addEventListener("click", close);

  menuRoot.querySelectorAll<HTMLButtonElement>(".menu-item").forEach((btn) =>
    btn.addEventListener("click", () => {
      const go = btn.dataset.go;
      if (btn.dataset.install !== undefined) {
        close();
        void promptInstall();
        return;
      }
      if (btn.dataset.subject !== undefined) {
        focusSubject = btn.dataset.subject;
        currentSubject = focusSubject;
        view = "timer";
      } else if (go === "home") {
        focusSubject = undefined;
        currentSubject = settings.lastSubject; // ana ekranda son seçilen ders geri gelsin
        view = "timer";
      } else if (go === "subjects") {
        view = "subjects";
      } else if (go === "stats") {
        view = "stats";
      } else if (go === "timetable") {
        view = "timetable";
      } else if (go === "assistant") {
        view = "assistant";
      } else if (go === "goals") {
        view = "goals";
        goalsEdit = undefined;
      } else if (go === "account") {
        view = "account";
      } else if (go === "friends") {
        view = "friends";
        refreshFriends();
      }
      editingGoal = undefined;
      close();
      render();
    }),
  );
}

// Esc ile menüyü kapat.
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && menuOpen) {
    menuOpen = false;
    renderMenu();
  }
});

// Boşluk tuşu: zamanlayıcı ekranında başlat / duraklat / devam et.
// Yazı kutusundaysan ya da bir düğme seçiliyse (boşluk zaten onu tıklar) karışmıyoruz.
document.addEventListener("keydown", (e) => {
  if (e.key !== " " || e.repeat || view !== "timer" || modalRoot.innerHTML) return;
  const target = e.target as HTMLElement;
  if (target.closest("input, textarea, select, button, [contenteditable]")) return;
  const btn = document.querySelector<HTMLButtonElement>("#pause, #resume, #work");
  if (!btn) return;
  e.preventDefault(); // sayfa aşağı kaymasın
  btn.click();
});

// ---------- Bulut eşitleme ----------

function syncStatusText(): string {
  if (syncState === "syncing") return "☁️ Eşitleniyor...";
  if (syncState === "error") return `⚠️ Eşitlenemedi: ${escapeHtml(syncError ?? "")}`;
  if (lastSyncAt) {
    const time = new Date(lastSyncAt).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
    return `✅ Kayıtlar hesabında (son eşitleme ${time})`;
  }
  return "☁️ Henüz eşitlenmedi.";
}

/**
 * Giriş yapılmışsa kayıtları eşitler. Sonuç gelince gerekiyorsa ekranı yeniler.
 * showResult: "Şimdi eşitle"ye basıldıysa sonucu mesajla da göster.
 */
async function runSync(showResult = false): Promise<void> {
  if (!authUser) return;
  syncState = "syncing";
  if (view === "account") render();

  const result = await sync(authUser.id);
  syncGoogle(); // arka planda; programı Google Calendar ile de eşitle
  syncState = result.ok ? "idle" : "error";
  syncError = result.error;
  if (result.ok) lastSyncAt = Date.now();
  if (showResult) toast(result.ok ? "Eşitlendi ✅" : `Eşitlenemedi: ${result.error}`);

  // Ekranı yenile: hesap ekranındaysa durum yazısı için, başka cihazdan yeni kayıt geldiyse
  // istatistikler için. Seans sürerken dokunmuyoruz; yazılmış süre de kaybolmasın.
  const running = phase === "work" || phase === "break";
  if (view === "account" || (result.changed && !running)) {
    const minutes = document.querySelector<HTMLInputElement>("#minutes")?.value;
    render();
    const input = document.querySelector<HTMLInputElement>("#minutes");
    if (input && minutes) input.value = minutes;
    updateDurationUi();
  }
}

/**
 * Programı Google Calendar ile eşitler (bağlıysa) ve bu haftanın + gelecek haftanın Google etkinliklerini indirir.
 * Google'dan gelen değişiklikler programı değiştirdiyse Supabase'e de yüklenir.
 */
async function syncGoogle(): Promise<void> {
  if (!authUser) return;
  const userId = authUser.id;
  const changed = await gcalSync(userId);
  if (changed && authUser?.id === userId) await sync(userId); // Google'dan gelen blok değişikliklerini buluta da yükle
  await Promise.all([fetchExternal(userId, 0), fetchExternal(userId, 1)]);
}

/** Ekranı yeniden çizer ama zamanlayıcıda yazılmış süreyi korur. Seans sürerken dokunmaz. */
function softRender(): void {
  if (phase === "work" || phase === "break") return;
  const minutes = document.querySelector<HTMLInputElement>("#minutes")?.value;
  render();
  const input = document.querySelector<HTMLInputElement>("#minutes");
  if (input && minutes) input.value = minutes;
  updateDurationUi();
}

// Google'dan yeni bilgi gelince: program sayfasında her şey, zamanlayıcıda "Programda şimdi" kartı,
// istatistikte "Plan ve gerçek" değişebilir. Sadece durum yazısı değiştiyse yalnız program sayfası.
onGcalChange((change) => {
  if (view === "timetable" || (change === "data" && (view === "timer" || view === "stats"))) softRender();
});

// Uygulamaya geri dönünce (telefonda sekme değiştirince) ve internet geri gelince eşitle.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) persistActive();
  else runSync();
});
window.addEventListener("pagehide", persistActive); // sekme/uygulama kapanıyor
window.addEventListener("online", () => runSync());

// ---------- Arkadaşlar ----------

/** Kendi durumumu arkadaşlara gönder (giriş yapılmışsa). */
function publishPresence(): void {
  if (!authUser || !(phase === "work" || phase === "break")) return;
  setPresence(authUser.id, {
    kind: phase,
    startedAt: timer.startTime,
    endsAt: Date.now() + timer.remainingMs,
    paused: timer.paused,
  });
}

/** "@mehmet: 🟢 çalışıyor · 23 dk kaldı" gibi durum yazısı. */
function presenceText(p: Presence | null): string {
  if (!isActive(p)) return "";
  if (p.paused) return "⏸ duraklattı";
  if (p.kind === "break") return "☕ arada";
  const left = Math.max(1, Math.round((p.endsAt - Date.now()) / 60000));
  if (left > SESSION.max) return "🟢 çalışıyor"; // süresiz seans (seçilebilen en uzun süreden fazla)
  return `🟢 çalışıyor · ${left} dk kaldı`;
}

/** Zamanlayıcı ekranındaki "şu an seninle çalışıyor" satırı (önbellekteki listeden çizilir). */
function updateTogetherLine(): void {
  const el = document.querySelector("#together");
  if (!el) return;
  const now = Date.now();
  const list = activeFriends.filter((f) => isActive(f.presence, now));
  const working = list.filter((f) => f.presence.kind === "work").map((f) => `@${escapeHtml(f.username)}`);
  const resting = list.filter((f) => f.presence.kind === "break").map((f) => `@${escapeHtml(f.username)}`);
  const iAmWorking = phase === "work";

  const parts: string[] = [];
  if (working.length)
    parts.push(`🔥 ${iAmWorking ? t("Şu an seninle çalışıyor") : t("Şu an çalışıyor")}: ${working.join(", ")}${iAmWorking ? "" : ` · ${t("sen de katıl!")}`}`);
  if (resting.length) parts.push(`☕ ${t("Arada")}: ${resting.join(", ")}`);
  el.innerHTML = parts.join("<br>");

  // Bilgisayardaki sağ sütun kartı: her arkadaş ayrı satırda, durumuyla.
  const side = document.querySelector("#side-friends");
  if (side) {
    side.innerHTML = list.length
      ? list
          .map((f) => `<li><span>@${escapeHtml(f.username)}</span><span class="muted small-note">${presenceText(f.presence)}</span></li>`)
          .join("")
      : `<li class="muted small-note">Şu an kimse çalışmıyor. İlk sen başla!</li>`;
  }
}

/** Aktif arkadaşları Supabase'den yeniden al. */
async function refreshTogether(): Promise<void> {
  if (!authUser) {
    activeFriends = [];
    return;
  }
  activeFriends = await loadActiveFriends(authUser.id);
  updateTogetherLine();
  if (isDesktop()) renderMenu(); // menüdeki "x kişi aktif" yazısı güncel kalsın
}

/** Boşta bekleyen zamanlayıcıdaki gaz mesajını (giriş/çıkıştan sonra) doğru adla yeniden yaz. */
function refreshIdleHype(): void {
  if (phase !== "idle") return;
  hypeMessage = hype.start(userName());
  const el = document.querySelector(".hype");
  if (el) el.textContent = hypeMessage; // tamamını yeniden çizme: yazılan süre kaybolmasın
}

/** Arkadaşlar ekranının verilerini yeniden al; ekrandaysak yeniden çiz. */
async function refreshFriends(): Promise<void> {
  if (!authUser) return;
  try {
    if (myProfile === undefined) {
      myProfile = await getMyProfile(authUser.id);
      refreshIdleHype(); // ad artık biliniyor
    }
    if (myProfile) {
      friendsData = await loadFriendsOverview(authUser.id);
      activeFriends = friendsData.friends
        .filter((f) => isActive(f.presence))
        .map((f) => ({ id: f.id, username: f.username, presence: f.presence! }));
    }
    friendsError = undefined;
  } catch (e) {
    friendsError = (e as Error).message;
  }
  if (view === "friends") rerenderKeeping("#friend-name", "#username-input");
  else if (isDesktop()) renderMenu(); // menüdeki istek rozeti güncel kalsın
}

/** Ekranı yeniden çizer ama verilen kutulara yazılmış metni korur. */
function rerenderKeeping(...selectors: string[]): void {
  const saved = selectors.map((sel) => document.querySelector<HTMLInputElement>(sel)?.value);
  const focused = document.activeElement?.id;
  render();
  selectors.forEach((sel, i) => {
    const input = document.querySelector<HTMLInputElement>(sel);
    if (input && saved[i]) input.value = saved[i]!;
  });
  if (focused) document.getElementById(focused)?.focus();
}

function renderFriends(): void {
  const back = `<button id="back" class="back">← Zamanlayıcıya dön</button>`;
  let body: string;

  if (!authUser) {
    body = `
      <section class="card account">
        <div class="card-title">Arkadaşlar</div>
        <p class="muted">Arkadaşlarınla birbirinizi gazzlamak için önce giriş yap.</p>
        <button id="go-account" class="primary">👤 Giriş yap</button>
      </section>`;
  } else if (myProfile === undefined) {
    body = `<section class="card"><p class="muted">Yükleniyor...</p></section>`;
  } else if (myProfile === null) {
    body = `
      <section class="card account">
        <div class="card-title">Kullanıcı adını seç</div>
        <p class="muted small-note">${t("Arkadaşların seni bu adla bulacak. Küçük harf, rakam ve _ ({min}-{max} karakter).", { min: LENGTH.usernameMin, max: LENGTH.usernameMax })}</p>
        <form id="username-form" class="inline-form">
          <input id="username-input" type="text" placeholder="örn. ahmet_k" maxlength="${LENGTH.usernameMax}" autocomplete="off" />
          <button class="small primary" type="submit">Kaydet</button>
        </form>
        ${friendsError ? `<p class="sync-status error">${escapeHtml(friendsError)}</p>` : ""}
      </section>`;
  } else {
    const data = friendsData;
    const incoming = data?.incoming ?? [];
    const outgoing = data?.outgoing ?? [];

    // Sıralama: sen + arkadaşlar, bu haftaki süreye göre.
    const me = {
      id: authUser.id,
      username: myProfile.username,
      todayMin: todayWorkMinutes(),
      weekMin: weekWorkMinutes(),
      status:
        phase === "work" || phase === "break"
          ? timer.paused ? "⏸ duraklattın" : phase === "work" ? "🟢 çalışıyorsun" : "☕ aradasın"
          : "",
      isMe: true,
    };
    const people = [
      me,
      ...(data?.friends ?? []).map((f) => ({ ...f, status: presenceText(f.presence), isMe: false })),
    ].sort((a, b) => b.weekMin - a.weekMin);

    const board = people
      .map((p, i) => {
        const medal = ["🥇", "🥈", "🥉"][i] ?? `${i + 1}.`;
        const removing = confirmRemoveFriend === p.id;
        return `
          <li class="friend-row ${p.isMe ? "me" : ""}">
            <span class="rank">${medal}</span>
            <div class="friend-info">
              <span class="friend-name">@${escapeHtml(p.username)}${p.isMe ? ` <span class="muted">(sen)</span>` : ""}</span>
              <span class="muted small-note">${p.status || "&nbsp;"}</span>
            </div>
            <div class="friend-times">
              <span><span class="muted small-note">bugün</span> ${formatMinutes(p.todayMin)}</span>
              <strong>${formatMinutes(p.weekMin)}</strong>
            </div>
            ${
              p.isMe
                ? `<span class="remove-spacer"></span>`
                : `<button class="small ${removing ? "danger" : "ghost"} remove-friend" data-id="${p.id}"
                     title="Arkadaşlıktan çıkar">${removing ? "Emin misin?" : "✕"}</button>`
            }
          </li>`;
      })
      .join("");

    const requestRow = (p: Profile, kind: "in" | "out") => `
      <li class="request-row">
        <span>@${escapeHtml(p.username)}</span>
        <span class="request-actions">
          ${
            kind === "in"
              ? `<button class="small primary accept" data-id="${p.id}">Kabul et</button>
                 <button class="small ghost reject" data-id="${p.id}">Reddet</button>`
              : `<span class="muted small-note">bekliyor</span>
                 <button class="small ghost reject" data-id="${p.id}">İptal</button>`
          }
        </span>
      </li>`;

    body = `
      ${
        incoming.length
          ? `<section class="card">
               <div class="card-title">Gelen istekler</div>
               <ul class="request-list">${incoming.map((p) => requestRow(p, "in")).join("")}</ul>
             </section>`
          : ""
      }
      <section class="card">
        <div class="card-title">Bu hafta <span class="muted">(proje adları gizli, sadece süreler)</span></div>
        ${data ? `<ul class="friend-list">${board}</ul>` : `<p class="muted">Yükleniyor...</p>`}
        ${data && data.friends.length === 0 ? `<p class="muted small-note">Henüz arkadaşın yok. Aşağıdan kullanıcı adıyla ekle!</p>` : ""}
        ${friendsError ? `<p class="sync-status error">${escapeHtml(friendsError)}</p>` : ""}
      </section>
      <section class="card">
        <div class="card-title">Arkadaş ekle</div>
        <form id="add-friend-form" class="inline-form">
          <input id="friend-name" type="text" placeholder="kullanıcı adı" maxlength="${LENGTH.usernameMax + 1}" autocomplete="off" />
          <button class="small primary" type="submit">Ekle</button>
        </form>
        ${outgoing.length ? `<ul class="request-list">${outgoing.map((p) => requestRow(p, "out")).join("")}</ul>` : ""}
        <p class="muted small-note">Senin kullanıcı adın: <strong>@${escapeHtml(myProfile.username)}</strong> · arkadaşlarına bunu söyle.
          <button class="small ghost" data-go-account>Değiştir</button></p>
      </section>`;
  }

  app.innerHTML = `${headerHtml()}${back}${body}`;

  document.querySelector("#back")!.addEventListener("click", () => {
    view = "timer";
    confirmRemoveFriend = undefined;
    render();
    refreshTogether();
  });
  document.querySelector("#go-account")?.addEventListener("click", () => {
    view = "account";
    render();
  });

  document.querySelector("[data-go-account]")?.addEventListener("click", () => {
    view = "account";
    render();
  });
  document.querySelector("#username-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.querySelector<HTMLInputElement>("#username-input")!;
    const error = await saveUsername(authUser!.id, input.value);
    if (error) {
      friendsError = error;
      rerenderKeeping("#username-input");
      return;
    }
    friendsError = undefined;
    myProfile = undefined; // yeniden yükle
    toast("Kullanıcı adın kaydedildi! 🎉");
    refreshFriends();
  });

  document.querySelector("#add-friend-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.querySelector<HTMLInputElement>("#friend-name")!;
    const { ok, message } = await sendFriendRequest(authUser!.id, input.value);
    toast(message);
    if (ok) {
      input.value = "";
      refreshFriends();
    }
  });

  document.querySelectorAll<HTMLButtonElement>(".accept").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const error = await acceptRequest(btn.dataset.id!, authUser!.id);
      toast(error ?? "Artık arkadaşsınız! Birbirinizi gazzlayın 🔥");
      refreshFriends();
    }),
  );
  document.querySelectorAll<HTMLButtonElement>(".reject").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const error = await removeFriendship(btn.dataset.id!, authUser!.id);
      if (error) toast(error);
      refreshFriends();
    }),
  );
  // Çıkarma iki adımlı: ilk basışta "Emin misin?", ikincide çıkarır.
  document.querySelectorAll<HTMLButtonElement>(".remove-friend").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id!;
      if (confirmRemoveFriend !== id) {
        confirmRemoveFriend = id;
        rerenderKeeping("#friend-name");
        return;
      }
      confirmRemoveFriend = undefined;
      const error = await removeFriendship(id, authUser!.id);
      toast(error ?? "Arkadaşlıktan çıkarıldı.");
      refreshFriends();
    }),
  );
}

// Her 30 saniyede bir: arkadaşlar ekranındaysan listeyi, zamanlayıcıdaysan "kim çalışıyor"u yenile.
// Sekme arka plandaysa boşuna istek atma.
window.setInterval(() => {
  if (document.hidden || !authUser) return;
  if (view === "friends") refreshFriends();
  else if (view === "timer") refreshTogether();
}, EVERY.friends);

// ---------- Hesap ekranı ----------

/**
 * Hesap sayfasının en üstündeki ad kartı.
 * Girişliyse: Gazzla kullanıcı adı (arkadaşlar seni bununla görür/bulur, gaz mesajları da bunu kullanır).
 * Girişsizse: kullanıcı adı olamaz (hesap yok); sadece bu cihazdaki hitap adı.
 */
function nameCardHtml(): string {
  if (authUser) {
    return `
    <section class="card account">
      <div class="card-title">Kullanıcı adın</div>
      <p class="muted small-note">Arkadaşların seni bu adla görür ve bulur; gaz mesajlarında da sana bununla seslenilir.
        Arkadaşlıkların ad değişince bozulmaz.</p>
      <form id="name-form" class="inline-form">
        <input id="name-input" type="text" maxlength="${LENGTH.usernameMax}" autocomplete="username" autocapitalize="none"
          placeholder="örn. ahmet_k" value="${escapeHtml(myProfile?.username ?? "")}" />
        <button type="submit" class="small primary">Kaydet</button>
      </form>
      <p class="muted small-note">${t("{min}-{max} karakter: İngilizce harf, rakam ve _.", { min: LENGTH.usernameMin, max: LENGTH.usernameMax })}</p>
    </section>`;
  }
  return `
    <section class="card account">
      <div class="card-title">Adın</div>
      <p class="muted small-note">Gaz mesajlarında sana bu adla seslenilir; bu cihazda saklanır.
        Giriş yapınca arkadaşlarının göreceği bir kullanıcı adı seçebilirsin.</p>
      <form id="name-form" class="inline-form">
        <input id="name-input" type="text" maxlength="${LENGTH.localName}" autocomplete="given-name"
          placeholder="Adın" value="${escapeHtml(localName())}" />
        <button type="submit" class="small primary">Kaydet</button>
      </form>
    </section>`;
}

/** Hesap sayfasında dil seçimi kartı. */
function langCardHtml(): string {
  return `
    <section class="card account">
      <div class="card-title">Dil · Language · Sprache</div>
      ${langPickerHtml()}
    </section>`;
}

function bindNameCard(): void {
  bindLangPicker(app);
  document.querySelector("#name-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.querySelector<HTMLInputElement>("#name-input")!;
    const btn = document.querySelector<HTMLButtonElement>("#name-form button")!;
    if (authUser) {
      const userId = authUser.id;
      btn.disabled = true;
      const error = await saveUsername(userId, input.value);
      btn.disabled = false;
      if (error) return toast(error);
      myProfile = { id: userId, username: normalizeUsername(input.value) };
      refreshFriends(); // arkadaş listesindeki kendi satırın da yeni adla gelsin
    } else {
      const name = input.value.trim().slice(0, LENGTH.localName);
      try {
        if (name) localStorage.setItem(KEYS.displayName, name);
        else localStorage.removeItem(KEYS.displayName);
      } catch {
        /* gizli pencere */
      }
    }
    hypeMessage = hype.start(userName());
    toast(userName() ? `Kaydedildi! Hadi ${userName()}, gazzla 🚀` : "Ad silindi.");
    render();
  });
}

function renderAccount(): void {
  const back = `<button id="back" class="back">← Zamanlayıcıya dön</button>`;

  if (authUser) {
    app.innerHTML = `
      ${headerHtml()}
      ${back}
      ${nameCardHtml()}
      ${langCardHtml()}
      <section class="card account">
        <div class="card-title">Hesap</div>
        <p>Giriş yapıldı: <strong>${escapeHtml(authUser.email)}</strong></p>
        <p class="sync-status ${syncState}">${syncStatusText()}</p>
        <button id="sync-now" class="small ghost" ${syncState === "syncing" ? "disabled" : ""}>☁️ Şimdi eşitle</button>
        <p class="muted small-note">Çalışma kayıtların, proje listen ve hedeflerin bu hesaba yükleniyor;
          aynı hesapla telefondan girince orada da görünür. Proje adlarını arkadaşların göremez.</p>
        <button id="sign-out" class="secondary" ${authBusy ? "disabled" : ""}>Çıkış yap</button>
      </section>`;
    bindNameCard();
    document.querySelector("#sync-now")!.addEventListener("click", () => runSync(true));
    document.querySelector("#sign-out")!.addEventListener("click", async () => {
      authBusy = true;
      render();
      await signOut();
      authBusy = false;
      toast("Çıkış yapıldı.");
      render();
    });
  } else {
    const signup = authMode === "signup";
    app.innerHTML = `
      ${headerHtml()}
      ${back}
      ${nameCardHtml()}
      ${langCardHtml()}
      <section class="card account">
        <div class="card-title">${signup ? "Hesap oluştur" : "Giriş yap"}</div>
        <p class="muted small-note">Giriş zorunlu değil; arkadaşlarınla ilerlemeyi paylaşmak için gerekecek.</p>
        <form id="auth-form" class="auth-form">
          <label>E-posta
            <input id="auth-email" type="email" autocomplete="email" required />
          </label>
          <label>Şifre ${signup ? `<span class="muted small-note">${t("(en az {n} karakter)", { n: LENGTH.passwordMin })}</span>` : ""}
            <input id="auth-password" type="password" minlength="${LENGTH.passwordMin}" required
              autocomplete="${signup ? "new-password" : "current-password"}" />
          </label>
          <button type="submit" class="primary" ${authBusy ? "disabled" : ""}>
            ${authBusy ? "Bekle..." : signup ? "Kayıt ol" : "Giriş yap"}
          </button>
        </form>
        <button id="auth-switch" class="small ghost">
          ${signup ? "Zaten hesabın var mı? Giriş yap" : "Hesabın yok mu? Kayıt ol"}
        </button>
      </section>`;

    bindNameCard();
    document.querySelector("#auth-switch")!.addEventListener("click", () => {
      authMode = signup ? "signin" : "signup";
      render();
    });

    document.querySelector("#auth-form")!.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = document.querySelector<HTMLInputElement>("#auth-email")!.value.trim();
      const password = document.querySelector<HTMLInputElement>("#auth-password")!.value;

      // Butonu kilitle ama ekranı baştan çizme (yoksa yazdıkların silinir).
      authBusy = true;
      const submit = document.querySelector<HTMLButtonElement>("#auth-form button[type=submit]")!;
      submit.disabled = true;
      submit.textContent = "Bekle...";

      // await: C++'taki future.get() gibi, cevap gelene kadar bu fonksiyon burada bekler
      // (ama ekran donmaz, tarayıcı başka işlere devam eder).
      if (signup) {
        const { error, needsConfirm } = await signUp(email, password);
        authBusy = false;
        if (error) {
          toast(error);
        } else if (needsConfirm) {
          toast("Hesap oluşturuldu! E-postana gelen onay linkine tıkla, sonra giriş yap.");
          authMode = "signin";
        } else {
          toast("Hesap oluşturuldu, hoş geldin! 🚀");
        }
      } else {
        const error = await signIn(email, password);
        authBusy = false;
        if (error) toast(error);
        else toast("Giriş yapıldı. Gazzla! 🚀");
      }
      render();
      // Hata olduysa e-posta kutusu boş kalmasın.
      const emailInput = document.querySelector<HTMLInputElement>("#auth-email");
      if (emailInput && !authUser) emailInput.value = email;
    });
  }

  document.querySelector("#back")!.addEventListener("click", () => {
    view = "timer";
    render();
  });
}

// ---------- Dersler ekranı ----------

function renderSubjects(): void {
  const subjects = loadSubjects();
  const totals = new Map(statsBySubject().map((r) => [r.subject, r.totalMin]));

  const rows = subjects.length
    ? subjects
        .map((name) => {
          const safe = escapeHtml(name);
          if (editingSubject === name) {
            return `
              <li class="subject-row">
                <form class="rename-form inline-form" data-subject="${safe}">
                  <input name="name" type="text" value="${safe}" maxlength="${LENGTH.project}" />
                  <button class="small primary" type="submit">Kaydet</button>
                  <button class="small cancel" type="button">Vazgeç</button>
                </form>
              </li>`;
          }
          const deleting = confirmDelete === name;
          return `
            <li class="subject-row">
              <div class="subject-info">
                <span class="subject-name">${userText(name)}</span>
                <span class="muted">${formatMinutes(totals.get(name) ?? 0)} toplam</span>
              </div>
              <div class="subject-actions">
                <button class="icon rename" data-subject="${safe}" title="Adını değiştir">✎</button>
                <button class="small ${deleting ? "danger" : "ghost"} delete" data-subject="${safe}">
                  ${deleting ? "Emin misin?" : "Sil"}
                </button>
              </div>
            </li>`;
        })
        .join("")
    : `<li class="muted empty">Henüz proje yok. Yukarıdan ilkini ekle.</li>`;

  app.innerHTML = `
    ${headerHtml()}
    <button id="back" class="back">← Zamanlayıcıya dön</button>
    <section class="card">
      <div class="card-title">Yeni proje</div>
      <form id="add-form" class="inline-form">
        <input id="add-name" type="text" placeholder="Örn. Analysis I" maxlength="${LENGTH.project}" />
        <button class="small primary" type="submit">Ekle</button>
      </form>
    </section>
    <section class="card">
      <div class="card-title">Projelerin</div>
      <ul class="subject-list">${rows}</ul>
      <p class="hint muted">Bir projeyi silmek geçmiş kayıtlarını silmez; istatistiklerde görünmeye devam eder.</p>
    </section>`;

  document.querySelector("#back")!.addEventListener("click", () => {
    view = "timer";
    editingSubject = confirmDelete = undefined;
    render();
  });

  // Ekle (Enter'a basmak da çalışır, çünkü bu bir <form>).
  document.querySelector("#add-form")!.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = document.querySelector<HTMLInputElement>("#add-name")!.value.trim();
    if (!name) return;
    if (!addSubject(name)) {
      toast(`"${name}" zaten listede.`);
      return;
    }
    runSync(); // giriş yapılmışsa hesaba da yükle
    toast(`${name} eklendi.`);
    render();
    document.querySelector<HTMLInputElement>("#add-name")?.focus();
  });

  document.querySelectorAll<HTMLButtonElement>(".rename").forEach((btn) =>
    btn.addEventListener("click", () => {
      editingSubject = btn.dataset.subject;
      confirmDelete = undefined;
      render();
      document.querySelector<HTMLInputElement>(".rename-form input")?.select();
    }),
  );

  document.querySelector(".rename-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const oldName = form.dataset.subject!;
    const newName = (form.elements.namedItem("name") as HTMLInputElement).value.trim();
    if (newName && newName !== oldName) {
      if (!renameSubject(oldName, newName)) {
        toast(`"${newName}" zaten listede.`);
        return;
      }
      renameBlocksSubject(oldName, newName); // programdaki blokları da yeni ada taşı
      runSync();
      if (currentSubject === oldName) currentSubject = newName;
      if (focusSubject === oldName) focusSubject = newName;
      if (settings.lastSubject === oldName) {
        settings.lastSubject = newName;
        saveSettings(settings);
      }
    }
    editingSubject = undefined;
    render();
  });

  document.querySelector(".rename-form .cancel")?.addEventListener("click", () => {
    editingSubject = undefined;
    render();
  });

  // Silme iki adımlı: ilk basışta "Emin misin?", ikincide siler.
  document.querySelectorAll<HTMLButtonElement>(".delete").forEach((btn) =>
    btn.addEventListener("click", () => {
      const name = btn.dataset.subject!;
      if (confirmDelete !== name) {
        confirmDelete = name;
        render();
        return;
      }
      removeSubject(name);
      runSync();
      if (currentSubject === name) currentSubject = undefined;
      if (focusSubject === name) focusSubject = undefined;
      if (settings.lastSubject === name) {
        settings.lastSubject = undefined;
        saveSettings(settings);
      }
      confirmDelete = undefined;
      toast(`${name} silindi.`);
      render();
    }),
  );
}

/**
 * 7 günlük sütun grafiği. goalMin verilirse kesikli "hedef" çizgisi çizilir
 * ve hedefi geçen günler yeşil olur (ders grafiğinde günlük hedef yok, verilmiyor).
 */
function daysChartHtml(days: { label: string; minutes: number }[], goalMin?: number): string {
  const maxDay = Math.max(goalMin ?? 1, ...days.map((d) => d.minutes), 1);
  const cols = days
    .map((d) => {
      const p = d.minutes / maxDay;
      const met = goalMin !== undefined && d.minutes >= goalMin;
      const today = d.label === "Bugün";
      return `
        <div class="col ${met ? "met" : ""} ${today ? "today" : ""}">
          <span class="col-val">${d.minutes > 0 ? Math.round(d.minutes) : ""}</span>
          <div class="col-bar" style="height:calc((100% - 20px) * ${p.toFixed(4)})"></div>
        </div>`;
    })
    .join("");
  const labels = days
    .map((d) => `<span class="${d.label === "Bugün" ? "today" : ""}">${d.label}</span>`)
    .join("");
  const goalLine =
    goalMin !== undefined
      ? `<div class="chart-goal" style="bottom:calc((100% - 20px) * ${(goalMin / maxDay).toFixed(4)})"><span>hedef ${formatMinutes(goalMin)}</span></div>`
      : "";
  return `
    <div class="chart">
      <div class="chart-cols">${goalLine}${cols}</div>
      <div class="chart-labels">${labels}</div>
    </div>`;
}

/** Sayfa başlığı: küçük üst yazı, büyük başlık, altında açıklama. */
function pageHeadHtml(kicker: string, title: string, sub = ""): string {
  return `
    <section class="page-head">
      <span class="setup-kicker">${kicker}</span>
      <h2>${title}</h2>
      ${sub ? `<p>${sub}</p>` : ""}
    </section>`;
}

function renderStats(): void {
  const rows = statsBySubject();
  const days = lastSevenDays();
  const weekTotal = rows.reduce((sum, r) => sum + r.weekMin, 0);
  const weekPct = settings.weeklyGoalMin > 0 ? Math.round((weekTotal / settings.weeklyGoalMin) * 100) : 0;
  const allTotal = rows.reduce((sum, r) => sum + r.totalMin, 0);
  const today = todayWorkMinutes();
  const streak = currentStreak(settings.dailyGoalMin);
  const sevenTotal = days.reduce((sum, d) => sum + d.minutes, 0);
  const avg = Math.round(sevenTotal / 7);
  const best = days.reduce((a, d) => (d.minutes > a.minutes ? d : a), days[0]);
  const maxWeek = Math.max(1, ...rows.map((r) => r.weekMin));

  const sub =
    weekTotal > 0
      ? t("Haftalık hedefinin <b>%{p}</b>'i tamam", { p: weekPct }) + (weekPct >= 100 ? ` — ${t("helal!")} 🎉` : `. ${t("Devam!")}`)
      : "Bu hafta henüz seans yok. İlk seansla grafiği doldur!";

  const projectRows = rows.length
    ? rows
        .map(
          (r) => `
        <li class="prow">
          <i class="chip-dot" style="--c:${subjectColor(r.subject)}"></i>
          <div class="prow-main">
            <div class="prow-top">
              <span class="prow-name">${subjectText(r.subject)}</span>
              <strong>${formatMinutes(r.weekMin)}</strong>
            </div>
            <div class="bar thin"><div class="fill" style="width:${(r.weekMin / maxWeek) * 100}%;background:${subjectColor(r.subject)}"></div></div>
            <div class="prow-sub">bugün ${formatMinutes(r.todayMin)} · toplam ${formatMinutes(r.totalMin)}</div>
          </div>
        </li>`,
        )
        .join("")
    : `<li class="empty muted">Henüz kayıt yok. İlk seansı başlat!</li>`;

  app.innerHTML = `
    ${headerHtml()}
    ${pageHeadHtml("İstatistikler", `Bu hafta <span class="grad-text">${formatMinutes(weekTotal)}</span>`, sub)}
    <section class="kpis">
      <div class="kpi"><span>Bugün</span><strong>${formatMinutes(today)}</strong>
        <small>${settings.dailyGoalMin > 0 ? `hedef ${formatMinutes(settings.dailyGoalMin)}` : ""}</small></div>
      <div class="kpi"><span>Bu hafta</span><strong>${formatMinutes(weekTotal)}</strong>
        <div class="bar thin"><div class="fill" style="width:${Math.min(100, weekPct)}%"></div></div></div>
      <div class="kpi"><span>Seri</span><strong>${streak} gün</strong>
        <small>${streak > 0 ? "🔥 bozma!" : "bugün başlat"}</small></div>
      <div class="kpi"><span>Toplam</span><strong>${formatMinutes(allTotal)}</strong>
        <small>${weekPauseCount()} duraklatma bu hafta</small></div>
    </section>
    <section class="card">
      <div class="card-head">
        <div class="card-title">Son 7 gün</div>
        <span class="muted card-meta">ort. ${formatMinutes(avg)}/gün${best && best.minutes > 0 ? ` · en iyi: ${best.label}` : ""}</span>
      </div>
      ${daysChartHtml(days, settings.dailyGoalMin)}
    </section>
    <section class="card">
      <div class="card-head">
        <div class="card-title">Projelere göre <span class="muted">${t("· bu hafta")}</span></div>
        <button type="button" id="manual-add" class="small ghost">+ Elle süre ekle</button>
      </div>
      <ul class="prows">${projectRows}</ul>
    </section>
    ${weekPlanCardHtml(authUser?.id)}`;
  document.querySelector("#manual-add")!.addEventListener("click", () => openManualModal(undefined));
}

// ---------- Hedefler sayfası ----------

/** Küçük dairesel ilerleme göstergesi (yüzde ortada). */
function miniRingHtml(pct: number, met: boolean): string {
  const c = 2 * Math.PI * 42;
  const off = c * (1 - Math.min(1, pct / 100));
  return `
    <div class="mini-ring ${met ? "met" : ""}">
      <svg viewBox="0 0 100 100">
        <defs>
          <linearGradient id="grad-mini" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#7dd3fc" /><stop offset="50%" stop-color="#6366f1" /><stop offset="100%" stop-color="#ff7a18" />
          </linearGradient>
          <linearGradient id="grad-mini-met" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#10b981" /><stop offset="100%" stop-color="#60a5fa" />
          </linearGradient>
        </defs>
        <circle cx="50" cy="50" r="42" class="mr-track" />
        <circle cx="50" cy="50" r="42" class="mr-bar" stroke-dasharray="${c}" stroke-dashoffset="${off}" />
      </svg>
      <span>${met ? "✓" : `%${Math.round(pct)}`}</span>
    </div>`;
}

/** Hedef düzenleme kutusu. unit: "dk" ya da "sa" (haftalık hedefler saat olarak yazılır). */
function goalEditorHtml(key: string, currentMin: number, unit: "dk" | "sa", presets: readonly number[], canRemove: boolean): string {
  const value = unit === "sa" ? Math.round((currentMin / 60) * 10) / 10 : currentMin;
  return `
    <div class="goal-editor" data-key="${escapeHtml(key)}">
      <div class="stepper small">
        <label class="stepper-value">
          <input id="goals-input" type="number" min="0.5" step="${unit === "sa" ? "0.5" : "5"}" inputmode="decimal" value="${value || ""}" />
          <span>${unit === "sa" ? "saat" : "dakika"}</span>
        </label>
      </div>
      <div class="presets">
        ${presets
          .map((v) => `<button type="button" class="preset ${v === value ? "selected" : ""}" data-v="${v}"><b>${v}</b><small>${unit}</small></button>`)
          .join("")}
      </div>
      <div class="row">
        ${canRemove ? `<button class="small ghost danger-text" id="goals-remove">Hedefi kaldır</button>` : ""}
        <button class="small ghost" id="goals-cancel">Vazgeç</button>
        <button class="small primary" id="goals-save" data-unit="${unit}">Kaydet</button>
      </div>
    </div>`;
}

function remainingText(done: number, goal: number, met: boolean): string {
  if (goal <= 0) return "";
  if (met) return t("Hedef tamam, <b>+{m}</b> bonus", { m: formatMinutes(done - goal) });
  return t("Hedefe <b>{m}</b> kaldı", { m: formatMinutes(goal - done) });
}

function renderGoals(): void {
  const daily = goalInfo("daily");
  const weekly = goalInfo("weekly");
  const dailyMet = daily.goal > 0 && daily.done >= daily.goal;
  const weeklyMet = weekly.goal > 0 && weekly.done >= weekly.goal;
  const dailyPct = daily.goal > 0 ? (daily.done / daily.goal) * 100 : 0;
  const weeklyPct = weekly.goal > 0 ? (weekly.done / weekly.goal) * 100 : 0;
  const streak = currentStreak(settings.dailyGoalMin);

  // Haftanın kalan günleri (bugün dahil; hafta pazartesi başlar).
  const daysLeft = 7 - ((new Date().getDay() + 6) % 7);
  const perDay = Math.ceil(Math.max(0, weekly.goal - weekly.done) / daysLeft);

  let sub: string;
  if (dailyMet && weeklyMet) sub = "Bugünün ve haftanın hedefi cepte. Gerisi bonus! 🏆";
  else if (dailyMet) sub = "Bugünkü hedef tamam 🎯 Haftalık hedef için böyle devam.";
  else if (daily.done > 0) sub = t("İyi gidiyorsun! Bugün için <b>{m}</b> daha.", { m: formatMinutes(daily.goal - daily.done) });
  else sub = "Bugün henüz başlamadın. Bir seans, ve çubuklar dolmaya başlar.";

  const tile = (kind: "daily" | "weekly") => {
    const info = kind === "daily" ? daily : weekly;
    const met = kind === "daily" ? dailyMet : weeklyMet;
    const pct = kind === "daily" ? dailyPct : weeklyPct;
    const editing = goalsEdit === kind;
    return `
      <article class="goal-tile ${met ? "met" : ""}">
        <div class="goal-tile-main">
          ${miniRingHtml(pct, met)}
          <div class="goal-tile-body">
            <span class="setup-kicker">${kind === "daily" ? "Bugün" : "Bu hafta"} · hedef ${formatMinutes(info.goal)}</span>
            <div class="goal-tile-nums"><strong>${formatMinutes(info.done)}</strong></div>
            <span class="goal-tile-left">${remainingText(info.done, info.goal, met)}</span>
          </div>
          ${editing ? "" : `<button class="icon goal-tile-edit" data-gedit="${kind}" title="Hedefi değiştir">✎</button>`}
        </div>
        ${
          editing
            ? kind === "daily"
              ? goalEditorHtml("daily", info.goal, GOALS.daily.unit, GOALS.daily.presets, false)
              : goalEditorHtml("weekly", info.goal, GOALS.weekly.unit, GOALS.weekly.presets, false)
            : ""
        }
      </article>`;
  };

  const subjects = loadSubjects();
  const projectItems = subjects.length
    ? subjects
        .map((name) => {
          const goal = subjectGoal(name);
          const done = weekWorkMinutes(name);
          const key = `p:${name}`;
          const editing = goalsEdit === key;
          const met = goal !== undefined && done >= goal;
          const pct = goal ? Math.min(100, (done / goal) * 100) : 0;
          return `
          <li class="pgoal ${met ? "met" : ""}">
            <div class="pgoal-row">
              <i class="chip-dot" style="--c:${projectColor(name)}"></i>
              <div class="prow-main">
                <div class="prow-top">
                  <span class="prow-name">${userText(name)} ${met ? "✅" : ""}</span>
                  <span class="pgoal-nums">${goal !== undefined ? `<b>${formatMinutes(done)}</b> / ${formatMinutes(goal)}` : `<span class="muted">${done > 0 ? `${formatMinutes(done)} · ` : ""}hedef yok</span>`}</span>
                </div>
                ${goal !== undefined ? `<div class="bar thin"><div class="fill" style="width:${pct}%"></div></div>` : ""}
              </div>
              ${
                editing
                  ? ""
                  : goal !== undefined
                    ? `<button class="icon" data-gedit="${escapeHtml(key)}" title="Hedefi değiştir">✎</button>`
                    : `<button class="small ghost" data-gedit="${escapeHtml(key)}">+ Hedef</button>`
              }
            </div>
            ${editing ? goalEditorHtml(key, goal ?? GOALS.projectDefaultMin, GOALS.project.unit, GOALS.project.presets, goal !== undefined) : ""}
          </li>`;
        })
        .join("")
    : `<li class="empty muted">Henüz proje yok. Ana ekranda "＋ Yeni proje" ile ekleyebilirsin.</li>`;

  app.innerHTML = `
    ${headerHtml()}
    ${pageHeadHtml("Hedefler", dailyMet ? t(`Bugün <span class="grad-text">kazandın.</span>`) : t(`Hedefine <span class="grad-text">%{p}</span> yakınsın.`, { p: Math.round(dailyPct) }), sub)}
    <section class="goal-tiles">
      ${tile("daily")}
      ${tile("weekly")}
    </section>
    <section class="insights">
      <div class="insight"><span>🔥</span><div><b>${streak} gün</b><small>üst üste günlük hedef</small></div></div>
      <div class="insight"><span>📅</span><div><b>${weeklyMet ? "Tamam!" : `${formatMinutes(perDay)}/gün`}</b><small>${weeklyMet ? "haftalık hedef cepte" : t("kalan {n} günde haftalık hedef için", { n: daysLeft })}</small></div></div>
    </section>
    <section class="card">
      <div class="card-head">
        <div class="card-title">Proje hedefleri</div>
        <span class="muted card-meta">haftalık · isteğe bağlı</span>
      </div>
      <ul class="prows">${projectItems}</ul>
    </section>
    <button class="primary" id="goals-start">Hedefe gazzla ${ico(ICONS.bolt)}</button>`;

  document.querySelectorAll<HTMLButtonElement>("[data-gedit]").forEach((b) =>
    b.addEventListener("click", () => {
      goalsEdit = b.dataset.gedit;
      render();
      const input = document.querySelector<HTMLInputElement>("#goals-input");
      input?.focus();
      input?.select();
    }),
  );
  document.querySelector("#goals-start")?.addEventListener("click", () => {
    view = "timer";
    goalsEdit = undefined;
    render();
  });

  const editor = document.querySelector<HTMLElement>(".goal-editor");
  if (!editor) return;
  const key = editor.dataset.key!;
  const input = editor.querySelector<HTMLInputElement>("#goals-input")!;
  const syncPresets = () =>
    editor
      .querySelectorAll<HTMLButtonElement>(".preset")
      .forEach((p) => p.classList.toggle("selected", Number(p.dataset.v) === Number(input.value)));
  input.addEventListener("input", syncPresets);
  editor.querySelectorAll<HTMLButtonElement>(".preset").forEach((p) =>
    p.addEventListener("click", () => {
      input.value = p.dataset.v!;
      syncPresets();
    }),
  );
  const close = () => {
    goalsEdit = undefined;
    render();
  };
  editor.querySelector("#goals-cancel")?.addEventListener("click", close);
  editor.querySelector("#goals-remove")?.addEventListener("click", () => {
    const name = key.slice(2);
    setSubjectGoal(name, undefined);
    runSync();
    toast(`${name} için hedef kaldırıldı.`);
    close();
  });
  const save = () => {
    const unit = editor.querySelector<HTMLButtonElement>("#goals-save")!.dataset.unit;
    const raw = Number(input.value);
    const minutes = Math.round(unit === "sa" ? raw * 60 : raw);
    if (!minutes || minutes <= 0) {
      toast("Hedef en az 1 dakika olmalı.");
      return;
    }
    if (key === "daily") {
      settings.dailyGoalMin = minutes;
      saveSettings(settings);
      toast(`Yeni günlük hedef: ${formatMinutes(minutes)}. Gazzla!`);
    } else if (key === "weekly") {
      settings.weeklyGoalMin = minutes;
      saveSettings(settings);
      toast(`Yeni haftalık hedef: ${formatMinutes(minutes)}. Gazzla!`);
    } else {
      const name = key.slice(2);
      setSubjectGoal(name, minutes);
      runSync();
      toast(`${name} için haftalık hedef: ${formatMinutes(minutes)}. Gazzla!`);
    }
    close();
  };
  editor.querySelector("#goals-save")?.addEventListener("click", save);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") save();
    if (e.key === "Escape") close();
  });
}

function bindGoalEditing(): void {
  document.querySelectorAll("[data-open-goals]").forEach((b) =>
    b.addEventListener("click", () => {
      view = "goals";
      goalsEdit = undefined;
      editingGoal = undefined;
      render();
    }),
  );
  document.querySelectorAll<HTMLButtonElement>(".goal-edit-btn").forEach((btn) =>
    btn.addEventListener("click", () => {
      editingGoal = btn.dataset.goal as GoalKind;
      render();
      document.querySelector<HTMLInputElement>("#goal-input")?.focus();
    }),
  );

  const save = () => {
    const value = Math.round(Number(document.querySelector<HTMLInputElement>("#goal-input")!.value));
    if (!value || value <= 0) {
      toast("Hedef en az 1 dakika olmalı.");
      return;
    }
    if (editingGoal === "subject") {
      setSubjectGoal(focusSubject!, value);
      runSync();
      editingGoal = undefined;
      toast(`${focusSubject} için haftalık hedef: ${formatMinutes(value)}. Gazzla!`);
      render();
      return;
    }
    if (editingGoal === "weekly") {
      settings.weeklyGoalMin = value;
      toast(`Yeni haftalık hedef: ${formatMinutes(value)}. Gazzla!`);
    } else {
      settings.dailyGoalMin = value;
      toast(`Yeni günlük hedef: ${value} dk. Gazzla!`);
    }
    saveSettings(settings);
    editingGoal = undefined;
    render();
  };
  document.querySelector("#goal-save")?.addEventListener("click", save);
  document.querySelector("#goal-remove")?.addEventListener("click", () => {
    setSubjectGoal(focusSubject!, undefined);
    runSync();
    editingGoal = undefined;
    toast(`${focusSubject} için hedef kaldırıldı.`);
    render();
  });
  // Kutudayken Enter'a basmak da kaydetsin.
  document.querySelector<HTMLInputElement>("#goal-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") save();
  });
}

// İlk açılışta bildirim izni iste (reddedilirse sadece ekrandaki mesaj ve ses kalır).
if ("Notification" in window && Notification.permission === "default") {
  Notification.requestPermission();
}

// ---------- Program: çalışma bloğu başlayınca haber ver ----------
// Her 20 saniyede bir bakıyoruz. Arka plandaki sekmede tarayıcı bunu dakikada bire indirebilir,
// o yüzden "tam başladığı dakika" değil, "son 2 dakika içinde başladı mı" diye soruyoruz.
const announcedBlocks = new Set<string>(); // "blokId:gün" — aynı blok için bir kez haber ver

function checkBlockStart(): void {
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  for (const b of blocksOn(now)) {
    if (b.kind !== "study" || nowMin < b.start || nowMin >= b.start + 2) continue;
    const key = `${b.id}:${now.toDateString()}`;
    if (announcedBlocks.has(key)) continue;
    announcedBlocks.add(key);
    if (phase === "work" || phase === "break") continue; // zaten çalışıyor, bölme
    notify(`${b.subject ?? "Çalışma"} bloğun başladı. Gazzla!`);
    if (view === "timer") {
      // Ekrana "Programda şimdi" kartı gelsin; yazılmış süre kaybolmasın.
      const minutes = document.querySelector<HTMLInputElement>("#minutes")?.value;
      render();
      const input = document.querySelector<HTMLInputElement>("#minutes");
      if (input && minutes) input.value = minutes;
      updateDurationUi();
    }
  }
}
window.setInterval(checkBlockStart, EVERY.blockCheck);

startI18n(); // önce çevirmen: sonra çizilen her şey seçilen dilde görünür
render();
whenOwner(restoreActive); // yarım kalmış seans varsa geri gelsin
initLanding();
initPwa(() => renderMenu());

// Açılışta daha önce giriş yapılmış mı bak; sonra giriş/çıkış olunca haberdar ol.
// Kullanıcı değişmediyse (Supabase arada oturumu sessizce yeniler) ekranı boşuna yeniden çizme.
// Giriş yapılınca (ya da açılışta zaten giriş yapılmışsa) kayıtları eşitle.
getCurrentUser().then((user) => {
  authUser = user;
  if (view === "account") render();
  publishPresence(); // geri gelen seans arkadaşlara da görünsün
  runSync();
  refreshFriends(); // istek sayısı menüde, kullanıcı adı hazır olsun
  refreshTogether();
});
onAuthChange((user) => {
  const changed = user?.id !== authUser?.id;
  authUser = user;
  if (!changed) return;
  if (!user) {
    syncState = "idle";
    lastSyncAt = undefined;
  }
  // Hesap değişti: arkadaş bilgilerini sıfırla, yeniden yükle.
  myProfile = undefined;
  friendsData = undefined;
  activeFriends = [];
  refreshIdleHype();
  if (view === "account" || view === "friends") render();
  runSync();
  refreshFriends();
  refreshTogether();
});
