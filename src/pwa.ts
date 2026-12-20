// Telefona kurulum (PWA): service worker kaydı + "Telefona yükle" düğmesi.
// - Android/Chrome/Edge: tarayıcı "beforeinstallprompt" olayını verir; onu saklayıp düğmeye basınca
//   tarayıcının kendi kurulum penceresini açarız.
// - iPhone/Safari: böyle bir olay yok; kullanıcıya Paylaş → "Ana Ekrana Ekle" adımlarını gösteririz.

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

let deferred: InstallEvent | null = null;
let onChange: () => void = () => {};

export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIos(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); // iPadOS kendini Mac gibi tanıtır
}

/** Menüde "Telefona yükle" gösterilsin mi: zaten kurulu uygulamada açıldıysa hayır. */
export function canOfferInstall(): boolean {
  return !isStandalone();
}

/** main.ts açılışta bir kez çağırır. changed: düğmenin görünümü değişince menüyü yeniden çizmek için. */
export function initPwa(changed: () => void): void {
  onChange = changed;
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        /* desteklenmiyorsa uygulama yine çalışır, sadece çevrimdışı açılmaz */
      });
    });
  }
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // tarayıcının kendi alt çubuğu yerine bizim düğmemiz
    deferred = e as InstallEvent;
    onChange();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    closeHelp();
    onChange();
  });
}

/** "Telefona yükle"ye basılınca. */
export async function promptInstall(): Promise<void> {
  if (deferred) {
    const ev = deferred;
    deferred = null;
    await ev.prompt();
    await ev.userChoice.catch(() => undefined);
    onChange();
    return;
  }
  showHelp();
}

function closeHelp(): void {
  document.querySelector(".install-help")?.remove();
}

function showHelp(): void {
  closeHelp();
  const ios = isIos();
  const steps = ios
    ? `<ol>
        <li>Bu sayfayı <b>Safari</b>'de aç (başka tarayıcıda bu seçenek olmayabilir).</li>
        <li>Alttaki <b>Paylaş</b> düğmesine bas (yukarı ok çıkan kare).</li>
        <li>Listeyi kaydırıp <b>Ana Ekrana Ekle</b>'yi seç, sonra <b>Ekle</b>.</li>
      </ol>`
    : `<ol>
        <li>Bu sayfayı <b>Chrome</b>'da (ya da Edge, Samsung Internet) aç.</li>
        <li>Sağ üstteki <b>⋮</b> menüsüne bas.</li>
        <li><b>Uygulamayı yükle</b> ya da <b>Ana ekrana ekle</b>'yi seç.</li>
      </ol>`;
  const box = document.createElement("div");
  box.className = "install-help";
  box.innerHTML = `
    <div class="install-card" role="dialog" aria-modal="true" aria-label="Telefona yükle">
      <img src="/icons/icon-192.png" alt="" class="install-icon" />
      <h3>Gazzla'yı telefona yükle</h3>
      <p class="muted">Ana ekranda logosuyla durur, uygulama gibi tam ekran açılır.</p>
      ${steps}
      <button class="primary install-ok">Tamam</button>
    </div>`;
  box.addEventListener("click", (e) => {
    if (e.target === box || (e.target as HTMLElement).closest(".install-ok")) closeHelp();
  });
  document.body.appendChild(box);
}
