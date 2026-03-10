(function () {
  const appRoot = document.getElementById("app");
  if (!appRoot) return;

  function updateToggleButton(url) {
    const btn = document.getElementById("toggleNavBtn");

    if (!btn) return;

    if (url === "/me") {

      btn.href = "/";

      btn.innerHTML = `
        <svg width="20" height="20" viewBox="0 0 24 24">
          <path fill="currentColor"
          d="M15.5 14h-.8l-.3-.3a6.5
          6.5 0 10-.7.7l.3.3v.8l5
          5 1.5-1.5-5-5zm-6
          0A4.5 4.5 0 119.5
          5a4.5 4.5 0 010 9z"/>
        </svg>
      `;

    } else {

      btn.href = "/me";

      btn.innerHTML = `
        <svg width="20" height="20" viewBox="0 0 24 24">
          <path fill="currentColor"
          d="M12 12c2.7 0 5-2.3 5-5s-2.3-5-5-5-5
          2.3-5 5 2.3 5 5 5zm0 2c-3.3
          0-10 1.7-10 5v3h20v-3c0-3.3-6.7-5-10-5z"/>
        </svg>
      `;

    }
  }

  function isInternalNavLink(a) {
    if (!a) return false;
    const href = a.getAttribute("href");
    if (!href) return false;
    if (a.hasAttribute("download")) return false;
    if (a.target && a.target !== "_self") return false;
    if (href.startsWith("http")) return false;
    if (href.startsWith("/logout")) return false;
    return href === "/" || href === "/me";
  }

  async function loadPage(url, push = true) {
    try {
      const sep = url.includes("?") ? "&" : "?";
      const r = await fetch(url + sep + "partial=1", {
        headers: { "X-Requested-With": "fetch" },
        credentials: "same-origin"
      });

      if (r.status === 401 || r.redirected) {
        window.location.href = url;
        return;
      }

      if (!r.ok) {
        window.location.href = url;
        return;
      }

      const html = await r.text();
      appRoot.innerHTML = html;

      if (push) {
        history.pushState({ url }, "", url);
      }

      updateToggleButton(url);

  
      if (typeof window.__initMusicPage === "function") {
        window.__initMusicPage(url);
      }
    } catch (e) {
      window.location.href = url;
    }
  }

  document.addEventListener("click", (e) => {
    const a = e.target.closest("a");
    if (!isInternalNavLink(a)) return;

    e.preventDefault();
    const href = a.getAttribute("href");
    loadPage(href, true);
  });

  window.addEventListener("popstate", () => {
    loadPage(location.pathname, false);
  });

  document.addEventListener("DOMContentLoaded", () => {
    updateToggleButton(location.pathname);
  });

  window.__loadMusicPage = loadPage;
})();