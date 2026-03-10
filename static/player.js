(function () {
  const playerBtn = document.getElementById("playerBtn");
  const playerOverlay = document.getElementById("playerOverlay");
  const playerClose = document.getElementById("playerClose");
  const playerDrawer = document.getElementById("playerDrawer");
  const playerHandle = document.getElementById("playerHandle");

  const audio = document.getElementById("audio");
  const pCover = document.getElementById("pCover");
  const pTrack = document.getElementById("pTrack");
  const pArtist = document.getElementById("pArtist");
  const pCur = document.getElementById("pCur");
  const pDur = document.getElementById("pDur");
  const pSeek = document.getElementById("pSeek");
  const pPrev = document.getElementById("pPrev");
  const pPlay = document.getElementById("pPlay");
  const pNext = document.getElementById("pNext");
  const pPlayIcon = document.getElementById("pPlayIcon");

  const DEFAULT_COVER = "/static/player-default.png";
  const pBgA = document.getElementById("pBgA");
  const pBgB = document.getElementById("pBgB");

  if (!audio || !playerBtn || !playerDrawer) return;

  let bgFlip = false;
  let currentIndex = -1;
  let isSeeking = false;

  window.__tracks = window.__tracks || [];

  function openPlayer(){ document.body.classList.add("player-open"); }
  function closePlayer(){ document.body.classList.remove("player-open"); }

  playerBtn.addEventListener("click", openPlayer);
  playerClose?.addEventListener("click", closePlayer);
  playerOverlay?.addEventListener("click", closePlayer);
  if (playerHandle) playerHandle.addEventListener("click", openPlayer);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closePlayer();
  });

  function isTouchDevice(){
    return window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  }

  if (playerDrawer && isTouchDevice()) {
    let startX = 0, startY = 0, isSwiping = false;

    playerDrawer.addEventListener("touchstart", (e) => {
      if (!document.body.classList.contains("player-open")) return;
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      isSwiping = true;
    }, { passive: true });

    playerDrawer.addEventListener("touchend", (e) => {
      if (!isSwiping) return;
      isSwiping = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      if (dx > 70 && Math.abs(dy) < 60) closePlayer();
    }, { passive: true });
  }

  if (isTouchDevice()) {
    let openStartX = 0, openStartY = 0;

    document.addEventListener("touchstart", (e) => {
      if (document.body.classList.contains("player-open")) return;
      const t = e.touches[0];
      if (t.clientX > window.innerWidth - 40) {
        openStartX = t.clientX;
        openStartY = t.clientY;
      } else {
        openStartX = 0;
      }
    }, { passive: true });

    document.addEventListener("touchend", (e) => {
      if (!openStartX) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - openStartX;
      const dy = t.clientY - openStartY;
      openStartX = 0;
      if (dx < -70 && Math.abs(dy) < 60) openPlayer();
    }, { passive: true });
  }

  function fmtTime(sec){
    if (!isFinite(sec) || sec < 0) sec = 0;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return m + ":" + String(s).padStart(2, "0");
  }

  function setPlayIcon(isPlaying){
    if (!pPlayIcon) return;
    pPlayIcon.innerHTML = isPlaying
      ? '<path fill="currentColor" d="M7 6h3v12H7zM14 6h3v12h-3z"/>'
      : '<path fill="currentColor" d="M8 5v14l11-7z"/>';
  }

  function resetProgressUI(){
    pCur.textContent = "0:00";
    pDur.textContent = "0:00";
    pSeek.value = 0;
    pSeek.max = 0;
  }

  function markPlaying(i){
    document.querySelectorAll(".item.playing").forEach(el => el.classList.remove("playing"));
    const el = document.querySelector(`.item[data-index="${i}"]`);
    if (el) el.classList.add("playing");
  }

  function setPlayerBg(url){
    if (!pBgA || !pBgB) return;

    const next = bgFlip ? pBgB : pBgA;
    const prev = bgFlip ? pBgA : pBgB;
    bgFlip = !bgFlip;

    const src = url || DEFAULT_COVER;

    next.classList.remove("is-on");

    const apply = () => {
      requestAnimationFrame(() => {
        prev.classList.remove("is-on");
        next.classList.add("is-on");
      });
    };

    if (next.getAttribute("src") === src) {
      apply();
      return;
    }

    next.onload = apply;
    next.onerror = apply;
    next.src = src;

    if (next.decode) next.decode().then(apply).catch(()=>{});
  }

  async function resolveUrlIfNeeded(u){
    const r = await fetch("/api/resolve?u=" + encodeURIComponent(u), {
      credentials: "same-origin"
    });
    const data = await r.json();
    if (data.error) throw new Error(data.error);
    return data.url;
  }

  async function playTrack(i){
    const list = window.__tracks || [];
    if (!list[i]) return;

    currentIndex = i;
    markPlaying(i);

    const it = list[i];
    const coverUrl = it.image || DEFAULT_COVER;

    pTrack.textContent = it.title || "Без названия";
    pArtist.textContent = it.artist || "";
    pCover.src = coverUrl;
    setPlayerBg(coverUrl);

    resetProgressUI();
    isSeeking = false;

    try {
      const finalUrl = await resolveUrlIfNeeded(it.url);
      audio.src = finalUrl;
      audio.currentTime = 0;
      await audio.play().catch(()=>{});
      setPlayIcon(true);
    } catch (_) {}
  }

  function playPause(){
    if (!audio.src) return;
    if (audio.paused) {
      audio.play().catch(()=>{});
      setPlayIcon(true);
    } else {
      audio.pause();
      setPlayIcon(false);
    }
  }

  function prev(){
    const list = window.__tracks || [];
    if (currentIndex <= 0 || !list.length) return;
    playTrack(currentIndex - 1);
  }

  function next(){
    const list = window.__tracks || [];
    if (currentIndex < 0 || currentIndex >= list.length - 1 || !list.length) return;
    playTrack(currentIndex + 1);
  }

  pPlay?.addEventListener("click", playPause);
  pPrev?.addEventListener("click", prev);
  pNext?.addEventListener("click", next);

  audio.addEventListener("ended", () => {
    const list = window.__tracks || [];
    if (currentIndex >= 0 && currentIndex < list.length - 1) next();
    else setPlayIcon(false);
  });

  audio.addEventListener("loadedmetadata", () => {
    const dur = audio.duration || 0;
    pDur.textContent = fmtTime(dur);
    pSeek.max = Math.floor(dur);
    if (!isSeeking) pSeek.value = Math.floor(audio.currentTime || 0);
  });

  audio.addEventListener("timeupdate", () => {
    if (isSeeking) return;
    pCur.textContent = fmtTime(audio.currentTime);
    pSeek.value = Math.floor(audio.currentTime || 0);
  });

  pSeek?.addEventListener("input", () => {
    isSeeking = true;
    pCur.textContent = fmtTime(Number(pSeek.value || 0));
  });

  pSeek?.addEventListener("change", () => {
    audio.currentTime = Number(pSeek.value || 0);
    isSeeking = false;
  });

  resetProgressUI();
  setPlayIcon(false);
  setPlayerBg(DEFAULT_COVER);

  window.playTrack = playTrack;
})();