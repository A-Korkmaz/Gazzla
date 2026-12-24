// Süren seansın cihazdaki kopyası. Seans sürerken düzenli olarak buraya yazılır; uygulama kapanırsa
// (sekme kapandı, telefon uygulamayı öldürdü, bilgisayar yeniden başladı) açılışta buradan geri gelir.
// C++ benzetmesi: programın belleğindeki değişkenler çıkışta silinir, o yüzden ara ara dosyaya yazıyoruz.
import { KEYS } from "./config";
import type { TimerState } from "./timer";

export interface ActiveSession extends TimerState {
  id: string; // kaydedilecek seansın kimliği: aynı seans iki kez kaydedilmesin
  kind: "work" | "break";
  subject?: string;
  openEnded: boolean;
  totalMs: number;
  seenAt: number; // uygulamanın açık olduğu bilinen son an
}

export function loadActive(): ActiveSession | undefined {
  try {
    const a = JSON.parse(localStorage.getItem(KEYS.active) ?? "null") as ActiveSession | null;
    return a?.id && a.startedAt && a.endAt ? a : undefined;
  } catch {
    return undefined;
  }
}

export function saveActive(a: ActiveSession): void {
  try {
    localStorage.setItem(KEYS.active, JSON.stringify(a));
  } catch {
    /* depo dolu: seans yine de bellekte sürer */
  }
}

export function clearActive(): void {
  localStorage.removeItem(KEYS.active);
}

/** Uygulama kapanana kadar gerçekten çalışılan süre. */
export function workedUntilSeen(a: ActiveSession): number {
  const until = Math.min(a.pausedAt ?? a.seenAt, a.endAt);
  return Math.max(0, until - a.startedAt - a.pausedTotalMs);
}

/**
 * Kaydın sahibi tek bir sekmedir (yoksa iki sekme aynı seansı iki kez kaydederdi). Tarayıcının kilidi
 * bir mutex gibi: sahip sekme kapanınca kendiliğinden açılır, sırada bekleyen sekme devralır.
 */
export function whenOwner(run: () => void): void {
  if (!navigator.locks) return run();
  navigator.locks
    .request(KEYS.active, () => {
      run();
      return new Promise<void>(() => {}); // sekme kapanana kadar bırakma
    })
    .catch(() => run());
}
