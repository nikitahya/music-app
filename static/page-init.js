(function () {

  let currentMenuTrack = null;
  let currentMenuCard = null;

  function openTrackMenu(e, track, card){
    const menu = document.getElementById("trackMenu");
    if (!menu) return;

    currentMenuTrack = track;
    currentMenuCard = card || null;

    menu.classList.remove("hidden");

    const menuWidth = 190;
    const menuHeight = menu.offsetHeight || 96;
    const gap = 8;

    let left = e.clientX;
    let top = e.clientY;


    if (left + menuWidth > window.innerWidth - 8) {
      left = window.innerWidth - menuWidth - 8;
    }

   
    if (top + menuHeight > window.innerHeight - 8) {
      top = window.innerHeight - menuHeight - 8;
    }


    if (left < 8) left = 8;
    if (top < 8) top = 8;

    menu.style.left = left + "px";
    menu.style.top = top + "px";
  }

  document.addEventListener("DOMContentLoaded", () => {

    const del = document.getElementById("menuDelete");
    const share = document.getElementById("menuShare");

    if (del){
      del.addEventListener("click", async () => {
        if (!currentMenuTrack) return;

        await fetch("/api/favorites/delete", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ url: currentMenuTrack.url })
        });


        if (currentMenuCard) {
          currentMenuCard.remove();
        }


        if (Array.isArray(window.__tracks)) {
          window.__tracks = window.__tracks.filter(t => t.url !== currentMenuTrack.url);
        }

        closeTrackMenu();
        currentMenuTrack = null;
        currentMenuCard = null;
      });
    }

    if (share){
      share.addEventListener("click", async () => {

        if (!currentMenuTrack) return;

        await navigator.clipboard.writeText(currentMenuTrack.url);

      });
    }

  });

  function closeTrackMenu(){
    const menu = document.getElementById("trackMenu");
    if (menu) menu.classList.add("hidden");
  }

  document.addEventListener("click", () => {
    closeTrackMenu();
  });
  function updatePageTitle(url) {
    const titleEl = document.getElementById("pageTitle");
    if (!titleEl) return;

    if (url === "/me") {
      titleEl.textContent = "Кабинет";
      document.title = "Кабинет";
    } else {
      titleEl.textContent = "Музыка";
      document.title = "Музыка";
    }
  }

  async function loadFavoriteUrls() {
    try {
      const r = await fetch("/api/favorites", {
        credentials: "same-origin"
      });
      const data = await r.json();
      const items = data.items || [];
      return new Set(items.map(x => x.url));
    } catch (_) {
      return new Set();
    }
  }

  async function initSearchPage() {
    const q = document.getElementById("q");
    const btn = document.getElementById("btn");
    const listEl = document.getElementById("list");
    const err = document.getElementById("err");
    const loadingEl = document.getElementById("searchLoading");

    if (!q || !btn || !listEl || !err || !loadingEl) return;

    if (btn.dataset.inited === "1") return;
    btn.dataset.inited = "1";

    async function search() {
      const s = (q.value || "").trim();
      err.textContent = "";
      listEl.innerHTML = "";
      if (!s) return;

      loadingEl.classList.remove("hidden");
      btn.disabled = true;
      q.disabled = true; 

      const r = await fetch("/api/search?q=" + encodeURIComponent(s), {
        credentials: "same-origin"
      });

      const data = await r.json();

      if (data.error) {
        err.textContent = "Ошибка: " + data.error + (data.detail ? (" (" + data.detail + ")") : "");
        loadingEl.classList.add("hidden");
        btn.disabled = false;
        q.disabled = false; 
        return;
      }

      const items = data.items || [];
      if (!items.length) {
        err.textContent = "Ничего не найдено.";
        loadingEl.classList.add("hidden");
        btn.disabled = false;
        q.disabled = false; 
        return;
      }

      window.__tracks = items;
      const favoriteUrls = await loadFavoriteUrls();

      items.forEach((it, i) => {
        const div = document.createElement("div");
        div.className = "item";
        div.dataset.index = String(i);
        div.dataset.index = String(i);

        const img = document.createElement("img");
        img.className = "item-cover";
        img.alt = "";
        img.src = it.image || "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";

        const meta = document.createElement("div");
        meta.className = "meta";

        const t = document.createElement("div");
        t.className = "title";
        t.textContent = it.title || "Без названия";

        const a = document.createElement("div");
        a.className = "artist";
        a.textContent = it.artist || "";

        meta.appendChild(t);
        meta.appendChild(a);

        div.appendChild(img);
        div.appendChild(meta);

        const favBtn = document.createElement("button");
        favBtn.className = "fav-btn";
        favBtn.type = "button";
        favBtn.textContent = "+";
        favBtn.title = "Добавить в избранное";

        if (favoriteUrls.has(it.url)) {
          favBtn.textContent = "✓";
          favBtn.classList.add("saved");
          favBtn.title = "Уже в избранном";
        }

        favBtn.addEventListener("click", async (e) => {
          e.stopPropagation();

          if (favBtn.classList.contains("saved")) return;

          try {
            const r = await fetch("/api/favorites/add", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              credentials: "same-origin",
              body: JSON.stringify({
                title: it.title || "",
                artist: it.artist || "",
                image: it.image || "",
                url: it.url || ""
              })
            });

            const data = await r.json();

            if (data.error) {
              err.textContent = "Не удалось добавить в избранное.";
              return;
            }

            favBtn.textContent = "✓";
            favBtn.classList.add("saved");
            favBtn.title = "Уже в избранном";
          } catch (_) {
            err.textContent = "Ошибка сети при добавлении в избранное.";
          }
        });

        div.appendChild(favBtn);

        div.addEventListener("click", () => {
          err.textContent = "";
          if (typeof window.playTrack === "function") {
            window.playTrack(i);
          }
        });

        listEl.appendChild(div);
      });
      loadingEl.classList.add("hidden");
      btn.disabled = false;
      q.disabled = false; 
    }

    btn.addEventListener("click", search);
    q.addEventListener("keydown", (e) => {
      if (e.key === "Enter") search();
    });
  }

  async function initCabinetPage() {
    const list = document.getElementById("favList");
    if (!list) return;

    if (list.dataset.inited === "1") return;
    list.dataset.inited = "1";

    list.innerHTML = "";

    try {
      const r = await fetch("/api/favorites", {
        credentials: "same-origin"
      });

      const data = await r.json();
      const items = data.items || [];

      window.__tracks = items;

      items.forEach((it, i) => {
        const div = document.createElement("div");
        div.className = "item";
        div.dataset.index = String(i);

        const img = document.createElement("img");
        img.className = "item-cover";
        img.src = it.image || "";
        img.alt = "";

        const meta = document.createElement("div");
        meta.className = "meta";

        const t = document.createElement("div");
        t.className = "title";
        t.textContent = it.title || "Без названия";

        const a = document.createElement("div");
        a.className = "artist";
        a.textContent = it.artist || "";

        meta.appendChild(t);
        meta.appendChild(a);

        const menuBtn = document.createElement("button");
        menuBtn.className = "fav-btn";
        menuBtn.type = "button";
        menuBtn.textContent = "⋯";
        menuBtn.title = "Действия";

        menuBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          openTrackMenu(e, it, div);
        });

        div.appendChild(img);
        div.appendChild(meta);
        div.appendChild(menuBtn);

        div.addEventListener("click", () => {
          if (typeof window.playTrack === "function") {
            window.playTrack(i);
          }
        });

        list.appendChild(div);
      });
    } catch (_) {
      list.innerHTML = "<div class='me-muted'>Не удалось загрузить избранное.</div>";
    }
  }

  function initPage(url) {
    updatePageTitle(url);

    if (url === "/me") {
      initCabinetPage();
    } else {
      initSearchPage();
    }
  }

  window.__initMusicPage = initPage;

  document.addEventListener("DOMContentLoaded", () => {
    initPage(location.pathname);
  });
})();