/**
 * Auto-Resume guard (always on)
 *
 * Problem: some videos/songs stop by themselves right at the start (YouTube
 * reacting to ad stripping, a quality switch re-buffering, ...), so you have
 * to press Space to play again.
 *
 * Fix: for the first few seconds of every new video, if the video pauses
 * WITHOUT you clicking or pressing a key, we press play again for you.
 * If YOU pause it (click, Space, K, media key...), we never interfere.
 */
(() => {
  const YTPV = globalThis.YTPV;

  const GUARD_MS = 10000;      // watch window after a new video starts loading
  const USER_GRACE_MS = 1500;  // a pause this soon after your click/key = your pause
  const MAX_RESUMES = 4;       // per video, so we never fight YouTube forever

  let lastUserAction = 0;
  let guardUntil = 0;
  let resumes = 0;
  let wantsPlay = false;       // video was playing / autoplaying before the stop
  const hooked = new WeakSet();

  const markUser = (e) => {
    // Clicks on our own UI (popovers, AI panel) are still "you".
    if (e.isTrusted) lastUserAction = Date.now();
  };
  for (const t of ['pointerdown', 'keydown', 'touchstart']) {
    window.addEventListener(t, markUser, true);
  }
  const userJustActed = () => Date.now() - lastUserAction < USER_GRACE_MS;
  const inGuard = () => Date.now() < guardUntil;

  function startGuard() {
    guardUntil = Date.now() + GUARD_MS;
    resumes = 0;
    wantsPlay = true;
  }

  function tryResume(video, why) {
    if (!video.paused || video.ended) return;
    if (!inGuard() || userJustActed() || resumes >= MAX_RESUMES) return;
    if (YTPV.isAdShowing?.() || YTPV.adActive) return;
    if (!YTPV.isWatchPage?.()) return;
    if (document.visibilityState !== 'visible') return; // background tab: YouTube waits on purpose
    resumes++;
    const p = video.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        // Fallback: YouTube's own play button.
        const btn = document.querySelector('#movie_player .ytp-play-button');
        if (btn && video.paused) btn.click();
      });
    }
    console.debug(`[YT Vibe] auto-resume (${why}) #${resumes}`);
  }

  function hook(video) {
    if (!video || hooked.has(video)) return;
    hooked.add(video);

    // YouTube reuses the same <video> for the next song: loadstart = new song.
    video.addEventListener('loadstart', startGuard);
    video.addEventListener('emptied', startGuard);

    video.addEventListener('playing', () => { wantsPlay = true; });

    video.addEventListener('pause', () => {
      if (!wantsPlay) return;
      if (userJustActed()) { wantsPlay = false; return; } // your pause: respect it
      // Give YouTube a moment (it sometimes pauses+plays itself during a switch).
      setTimeout(() => tryResume(video, 'pause'), 250);
      setTimeout(() => tryResume(video, 'pause-retry'), 1200);
    });

    // Video loaded but never started (stuck on first frame).
    const stuckCheck = () => setTimeout(() => {
      if (wantsPlay && video.paused && video.currentTime < 3) tryResume(video, 'stuck');
    }, 1500);
    video.addEventListener('loadeddata', stuckCheck);
    video.addEventListener('canplay', stuckCheck);

    // A video that is already loading when we attach.
    if (video.currentTime < 3) startGuard();
  }

  // After an ad is skipped the real video sometimes stays paused.
  document.addEventListener('ytpv-ad-end', () => {
    startGuard();
    const v = YTPV.getVideo?.();
    if (v) setTimeout(() => tryResume(v, 'after-ad'), 600);
  });

  // New video page in YouTube's SPA navigation.
  document.addEventListener('yt-navigate-finish', () => {
    if (YTPV.isWatchPage?.()) startGuard();
  });

  // Cheap: find the (possibly replaced) <video> element once a second.
  setInterval(() => hook(YTPV.getVideo?.()), 1000);
})();
