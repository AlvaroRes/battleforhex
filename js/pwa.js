// PWA helpers: service worker registration and the "Install app" button.
// iOS/macOS Safari have no install prompt, so we show short instructions there.

const isStandalone = () =>
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.navigator.standalone === true;

const ua = navigator.userAgent;
const isIOS = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
const isSafari = /Safari/.test(ua) && !/Chrome|CriOS|FxiOS|Edg/.test(ua);
const isMac = ua.includes('Macintosh') && !isIOS;

export function setupPwa() {
    // Packaged apps (Mac, Windows, Android) ship their files: no service worker, no install button.
    if (document.querySelector('meta[name="hex-build"]')?.content === 'app') {
        document.querySelectorAll('.btn-install').forEach((b) => b.classList.add('hidden'));
        return;
    }
    if ('serviceWorker' in navigator && location.protocol !== 'file:' && !document.querySelector('meta[name="hex-build"]')) {
        // A new version took over this page: reload once so everything is the new version.
        const hadController = !!navigator.serviceWorker.controller;
        let reloading = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (!hadController || reloading) return;
            reloading = true;
            location.reload();
        });
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('/sw.js')
                .then((reg) => reg.update())
                .catch((e) => console.warn('SW registration failed', e));
        });
    }

    const buttons = document.querySelectorAll('.btn-install');
    const help = document.getElementById('install-help');
    const helpText = document.getElementById('install-help-text');
    let deferredPrompt = null;

    const show = (visible) => buttons.forEach((b) => b.classList.toggle('hidden', !visible));

    if (isStandalone()) {
        show(false);
        document.documentElement.classList.add('standalone');
        return;
    }

    // Chrome / Edge / Android: real install prompt
    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredPrompt = e;
        show(true);
    });
    window.addEventListener('appinstalled', () => show(false));

    // Safari: manual instructions
    if (isIOS || (isMac && isSafari)) show(true);

    buttons.forEach((btn) => btn.addEventListener('click', async () => {
        if (deferredPrompt) {
            deferredPrompt.prompt();
            await deferredPrompt.userChoice;
            deferredPrompt = null;
            show(false);
            return;
        }
        if (isIOS) {
            helpText.innerHTML = isSafari
                ? 'Tap the <b>Share</b> button <span class="share-icon">⬆︎</span> at the bottom of Safari, then choose <b>Add to Home Screen</b>.'
                : 'Open this page in <b>Safari</b>, tap <b>Share</b> <span class="share-icon">⬆︎</span> and choose <b>Add to Home Screen</b>.';
        } else if (isMac && isSafari) {
            helpText.innerHTML = 'In the Safari menu bar choose <b>File → Add to Dock…</b> and click <b>Add</b>.';
        } else {
            helpText.innerHTML = 'Use your browser menu and choose <b>Install app</b> (or <b>Add to Home Screen</b>).';
        }
        help.classList.remove('hidden');
    }));

    document.getElementById('install-help-close')?.addEventListener('click', () => help.classList.add('hidden'));
}
