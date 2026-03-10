import re
import os
import time
import base64
import hmac
import secrets
import hashlib
import sqlite3
from datetime import datetime, timedelta
from typing import List, Dict, Any
from urllib.parse import urlparse

import requests
from bs4 import BeautifulSoup

from fastapi import FastAPI, Request, Query, Form
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from fastapi import Response


DB_PATH = "/app/data/music.db"
SESSION_COOKIE = "music_session"
SESSION_DAYS = 30

RESOLVE_CACHE: dict[str, tuple[str, float]] = {}
RESOLVE_TTL = 6 * 60 * 60

BASE_DIR = os.path.dirname(__file__)



def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = db()
    cur = conn.cursor()

    cur.execute("""
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        pass_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS favorites (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        title TEXT,
        artist TEXT,
        image TEXT,
        url TEXT NOT NULL,
        added_at TEXT NOT NULL,
        UNIQUE(user_id, url),
        FOREIGN KEY(user_id) REFERENCES users(id)
    )
    """)

    conn.commit()
    conn.close()



def _b64e(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode("ascii").rstrip("=")


def _b64d(s: str) -> bytes:
    pad = "=" * (-len(s) % 4)
    return base64.urlsafe_b64decode((s + pad).encode("ascii"))


def hash_password(pw: str, iterations: int = 200_000) -> str:
    pw_bytes = (pw or "").encode("utf-8")
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", pw_bytes, salt, iterations, dklen=32)
    return f"pbkdf2_sha256${iterations}${_b64e(salt)}${_b64e(dk)}"


def verify_password(pw: str, stored: str) -> bool:
    try:
        algo, it_s, salt_s, hash_s = (stored or "").split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        iterations = int(it_s)
        salt = _b64d(salt_s)
        expected = _b64d(hash_s)
        dk = hashlib.pbkdf2_hmac(
            "sha256",
            (pw or "").encode("utf-8"),
            salt,
            iterations,
            dklen=len(expected),
        )
        return hmac.compare_digest(dk, expected)
    except Exception:
        return False



def create_session(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    now = datetime.now().isoformat()
    exp = (datetime.now() + timedelta(days=SESSION_DAYS)).isoformat()

    conn = db()
    cur = conn.cursor()
    cur.execute(
        "INSERT INTO sessions(token, user_id, created_at, expires_at) VALUES(?, ?, ?, ?)",
        (token, user_id, now, exp)
    )
    conn.commit()
    conn.close()
    return token


def get_user_by_session(request: Request):
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        return None

    conn = db()
    cur = conn.cursor()
    cur.execute("""
      SELECT u.id, u.username, s.expires_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token = ?
    """, (token,))
    row = cur.fetchone()

    if not row:
        conn.close()
        return None

    try:
        exp = datetime.fromisoformat(row["expires_at"])
    except Exception:
        exp = None

    if not exp or exp < datetime.now():
        cur.execute("DELETE FROM sessions WHERE token=?", (token,))
        conn.commit()
        conn.close()
        return None

    conn.close()
    return {"id": row["id"], "username": row["username"]}


def require_auth_page(request: Request):
    user = get_user_by_session(request)
    if not user:
        return None, RedirectResponse("/login", status_code=303)
    return user, None

def require_auth_api(request: Request):
    user = get_user_by_session(request)
    if not user:
        return None, JSONResponse({"error": "no_access"}, status_code=401)
    return user, None


def get_the_right_input(query: str) -> str:
    stripped = query.strip()
    words = stripped.split()
    if len(words) == 1:
        return words[0]
    else:
        return "%20".join(words)


def resolve_redirect(url: str) -> str:
    headers = {"User-Agent": "Mozilla/5.0"}
    with requests.Session() as s:
        try:
            r = s.head(url, allow_redirects=True, timeout=7, headers=headers)
            if r.url:
                return r.url
        except Exception:
            pass

        r = s.get(url, allow_redirects=True, timeout=10, headers=headers, stream=True)
        r.close()
        if r.url:
            return r.url

    return url


def parse(query: str):
    my_official_url = os.environ.get("MY_OFFICIAL_URL", "").rstrip("/")
    if not my_official_url:
        raise RuntimeError("MY_OFFICIAL_URL is not set")

    url = f"{my_official_url}/search?q={query}"
    headers = {"User-Agent": "Mozilla/5.0"}

    response = requests.get(url, headers=headers, timeout=15).text
    response = BeautifulSoup(response, "lxml")


    try:
        h = response.find("h2", attrs={"class": "tracks__title content-item-title"})
        if h and h.text:
            return [], [], [], []
    except Exception:
        pass

    count = response.find_all("a", attrs={"class": "pagination__link pagination__btn"})
    url_with_tracks = [f"/search?q={query}"]
    for item in count:
        href = item.get("href")
        if href:
            url_with_tracks.append(href)

    global_names = []
    global_artists = []
    global_images = []
    global_tracks = []

    for item in url_with_tracks:
        url = f"{my_official_url}{item}"
        html = requests.get(url, headers=headers, timeout=15).text
        soup = BeautifulSoup(html, "lxml")

        names = soup.find_all("div", attrs={"class": "track__title"})
        artists = soup.find_all("div", attrs={"class": "track__desc"})
        images = soup.find_all("div", class_="track__img")
        tracks = soup.find_all("a", class_="track__download-btn")

        i = 0
        while i < len(names):
            names[i] = names[i].text.strip()
            i += 1

        i = 0
        while i < len(artists):
            artists[i] = artists[i].text.strip()
            i += 1

        i = 0
        while i < len(tracks):
            tracks[i] = tracks[i].get("href") or ""
            i += 1

        i = 0
        while i < len(images):
            st = images[i].get("style") or ""
            match = re.search(r"url\([\'\"]?(.*?)[\'\"]?\)", st)
            images[i] = match.group(1) if match else ""
            i += 1

        global_names.append(names)
        global_artists.append(artists)
        global_images.append(images)
        global_tracks.append(tracks)

    return global_names, global_artists, global_images, global_tracks


def flatten_results(names, artists, images, tracks) -> List[Dict[str, Any]]:
    out = []
    my_official_url = os.environ.get("MY_OFFICIAL_URL", "").rstrip("/")

    pages = min(len(names), len(artists), len(images), len(tracks))
    for p in range(pages):
        nlist, alist, ilist, tlist = names[p], artists[p], images[p], tracks[p]
        m = min(len(nlist), len(alist), len(ilist), len(tlist))
        for i in range(m):
            href = (tlist[i] or "").strip()
            img = (ilist[i] or "").strip()

            if not href:
                continue

            if href.startswith("/"):
                href = my_official_url + href
            if img.startswith("/"):
                img = my_official_url + img

            out.append({
                "title": nlist[i],
                "artist": alist[i],
                "image": img,
                "url": href
            })

    return out



app = FastAPI()
init_db()

templates = Jinja2Templates(directory=os.path.join(BASE_DIR, "templates"))
app.mount("/static", StaticFiles(directory=os.path.join(BASE_DIR, "static")), name="static")



@app.get("/login", response_class=HTMLResponse)
async def login_page(request: Request, err: str = ""):
    msg = "Неверный логин или пароль" if err else ""
    return templates.TemplateResponse("login.html", {"request": request, "error": msg})


@app.post("/login")
async def login(request: Request, username: str = Form(...), password: str = Form(...)):

    conn = db()
    cur = conn.cursor()

    user = cur.execute(
        "SELECT id, username, pass_hash FROM users WHERE username=?",
        (username.strip(),)
    ).fetchone()

    if not user or not verify_password(password, user["pass_hash"]):
        conn.close()
        return RedirectResponse("/login?err=1", status_code=303)

    token = secrets.token_urlsafe(32)
    now = datetime.now().isoformat()
    exp = (datetime.now() + timedelta(days=SESSION_DAYS)).isoformat()

    cur.execute(
        "INSERT INTO sessions(token, user_id, created_at, expires_at) VALUES(?, ?, ?, ?)",
        (token, user["id"], now, exp)
    )
    conn.commit()
    conn.close()

    resp = RedirectResponse("/", status_code=303)
    resp.set_cookie(
        key=SESSION_COOKIE,         
        value=token,
        httponly=True,
        samesite="lax",
        max_age=SESSION_DAYS * 24 * 3600,
        path="/",
    )
    return resp

@app.get("/logout")
async def logout(request: Request):
    token = request.cookies.get(SESSION_COOKIE)

    if token:
        conn = db()
        cur = conn.cursor()
        cur.execute("DELETE FROM sessions WHERE token=?", (token,))
        conn.commit()
        conn.close()

    resp = RedirectResponse("/login", status_code=303)
    resp.delete_cookie(SESSION_COOKIE, path="/")
    return resp

@app.get("/register", response_class=HTMLResponse)
async def register_page(request: Request, err: str = "", ok: str = ""):
    return templates.TemplateResponse("register.html", {
        "request": request,
        "error": err,
        "ok": ok,
    })


@app.post("/register", response_class=HTMLResponse)
async def register_post(
    request: Request,
    username: str = Form(...),
    password: str = Form(...),
    password2: str = Form(...)
):
    username = (username or "").strip()
    password = password or ""
    password2 = password2 or ""

    if not username or not password:
        return templates.TemplateResponse("register.html", {
            "request": request,
            "error": "Заполните все поля.",
            "ok": "",
        })

    if len(username) < 3:
        return templates.TemplateResponse("register.html", {
            "request": request,
            "error": "Логин должен быть не короче 3 символов.",
            "ok": "",
        })

    if len(password) < 4:
        return templates.TemplateResponse("register.html", {
            "request": request,
            "error": "Пароль должен быть не короче 4 символов.",
            "ok": "",
        })

    if password != password2:
        return templates.TemplateResponse("register.html", {
            "request": request,
            "error": "Пароли не совпадают.",
            "ok": "",
        })

    conn = db()
    cur = conn.cursor()

    exists = cur.execute(
        "SELECT id FROM users WHERE username = ?",
        (username,)
    ).fetchone()

    if exists:
        conn.close()
        return templates.TemplateResponse("register.html", {
            "request": request,
            "error": "Такой логин уже занят.",
            "ok": "",
        })

    cur.execute("""
        INSERT INTO users(username, pass_hash, created_at)
        VALUES(?, ?, ?)
    """, (
        username,
        hash_password(password),
        datetime.now().isoformat()
    ))

    conn.commit()
    conn.close()

    return templates.TemplateResponse("register.html", {
        "request": request,
        "error": "",
        "ok": "Вы успешно зарегистрировались. Добро пожаловать.",
    })

@app.get("/", response_class=HTMLResponse)
async def music_page(request: Request, partial: int = 0):
    user, redir = require_auth_page(request)
    if redir:
        return redir

    tpl = "music_partial.html" if partial else "music.html"
    return templates.TemplateResponse(tpl, {
        "request": request,
        "user": user,
        "page_title": "Музыка",
    })

@app.get("/me", response_class=HTMLResponse)
async def me_page(request: Request, partial: int = 0):
    user, redir = require_auth_page(request)
    if redir:
        return redir

    tpl = "me_partial.html" if partial else "me.html"
    return templates.TemplateResponse(tpl, {
        "request": request,
        "user": user,
        "page_title": "Кабинет",
    })

@app.get("/api/search")
async def api_search(request: Request, q: str = Query("", min_length=1, max_length=80)):
    user, err = require_auth_api(request)
    if err:
        return err

    try:
        query = get_the_right_input(q)
        names, artists, images, tracks = parse(query)
        items = flatten_results(names, artists, images, tracks)
        return {"items": items}
    except Exception as e:
        return JSONResponse({"error": "search_failed", "detail": f"{type(e).__name__}: {e}"}, status_code=500)


@app.get("/api/resolve")
async def api_resolve(request: Request, u: str = Query(..., min_length=5, max_length=2000)):
    user, err = require_auth_api(request)
    if err:
        return err

    allowed_host = urlparse(os.environ.get("MY_OFFICIAL_URL", "")).netloc
    host = urlparse(u).netloc
    if allowed_host and host != allowed_host:
        return JSONResponse({"error": "forbidden_host"}, status_code=400)

    now = time.time()

    hit = RESOLVE_CACHE.get(u)
    if hit:
        final_url, exp = hit
        if exp > now:
            return {"url": final_url}

    try:
        final_url = resolve_redirect(u)
        RESOLVE_CACHE[u] = (final_url, now + RESOLVE_TTL)
        return {"url": final_url}
    except Exception as e:
        return JSONResponse({"error": "resolve_failed", "detail": f"{type(e).__name__}: {e}"}, status_code=500)

@app.get("/api/favorites")
async def api_favorites(request: Request):
    user, err = require_auth_api(request)
    if err:
        return err

    conn = db()
    cur = conn.cursor()

    rows = cur.execute("""
        SELECT id, title, artist, image, url, added_at
        FROM favorites
        WHERE user_id = ?
        ORDER BY id DESC
    """, (user["id"],)).fetchall()

    conn.close()

    items = []
    for row in rows:
        items.append({
            "id": row["id"],
            "title": row["title"] or "",
            "artist": row["artist"] or "",
            "image": row["image"] or "",
            "url": row["url"] or "",
            "added_at": row["added_at"] or "",
        })

    return {"items": items}

@app.post("/api/favorites/add")
async def api_favorites_add(request: Request):
    user, err = require_auth_api(request)
    if err:
        return err

    data = await request.json()

    title = (data.get("title") or "").strip()
    artist = (data.get("artist") or "").strip()
    image = (data.get("image") or "").strip()
    url = (data.get("url") or "").strip()

    if not url:
        return JSONResponse(
            {"error": "bad_request", "detail": "url is required"},
            status_code=400
        )

    conn = db()
    cur = conn.cursor()

    cur.execute("""
        INSERT OR IGNORE INTO favorites(user_id, title, artist, image, url, added_at)
        VALUES(?, ?, ?, ?, ?, ?)
    """, (
        user["id"],
        title,
        artist,
        image,
        url,
        datetime.now().isoformat()
    ))

    conn.commit()
    conn.close()

    return {"ok": True}

@app.post("/api/favorites/delete")
async def api_favorites_delete(request: Request):
    user, err = require_auth_api(request)
    if err:
        return err

    data = await request.json()
    url = (data.get("url") or "").strip()

    if not url:
        return JSONResponse(
            {"error": "bad_request", "detail": "url is required"},
            status_code=400
        )

    conn = db()
    cur = conn.cursor()

    cur.execute("""
        DELETE FROM favorites
        WHERE user_id = ? AND url = ?
    """, (user["id"], url))

    conn.commit()
    conn.close()

    return {"ok": True}