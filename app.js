"use strict";
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get: (k) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } },
  set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} }
};
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

let token = store.get("token");
let tab = store.get("tab") || "home";
let S = null, lastJson = "", shellKey = "", animate = true, dir = 1;
let authMode = "login", authError = "", guestsSeg = "arrivals", edit = false;
let pw = false, pwError = "", pushState = "";
let sheet = null, sheetFresh = false, layerCache = "", firstNav = true;
let pop = "";                 // élément à animer au prochain rendu
let theme = store.get("theme") || "light";
const qty = {};               // panier du bar (conservé sur l'appareil)
try { Object.assign(qty, JSON.parse(store.get("cart") || "{}")); } catch {}
const saveCart = () => store.set("cart", Object.keys(qty).length ? JSON.stringify(qty) : "");
const draft = {};             // saisies conservées entre deux rendus

/* ---------- Thème ---------- */
const mq = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const eff = theme === "auto" ? (mq.matches ? "dark" : "light") : theme;
  document.documentElement.dataset.theme = eff;
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = eff === "dark" ? "#0e0d12" : "#f7f4ee";
}
mq.addEventListener?.("change", () => { if (theme === "auto") { applyTheme(); render(); } });
applyTheme();
const effTheme = () => document.documentElement.dataset.theme;

/* ---------- Icônes ---------- */
const P = {
  home: "M3 11.5 12 4l9 7.5M5.5 10v9.5h13V10",
  bar: "M5 4h14l-7 8zM12 12v7.5M8 20h8",
  act: "M5 4h14v16H5zM9 12.2l2.2 2.2L15.6 10",
  game: "M9 18V6l10-2v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM19 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  guests: "M16 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V19M10 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 19v-1.2a3 3 0 0 0-2.2-2.9M15.5 5.2a3 3 0 0 1 0 5.6",
  cake: "M4 20h16M5 20v-7h14v7M5 16c2.3 1.8 4.7 1.8 7 0s4.7-1.8 7 0M12 13V9M12 6.5c1.2-1 1.2-2 0-3-1.2 1-1.2 2 0 3z",
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4",
  moon: "M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  help: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM9.5 9.2a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1 1-1.1 1.8M12 17h.01",
  arrow: "M7 17 17 7M8 7h9v9",
  out: "M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3M16 16l4-4-4-4M20 12H9"
};
const icon = (k, cls = "") => `<svg class="${cls || "i"}" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[k]}"/></svg>`;
const navIcon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${P[k]}"/></svg>`;
const TABS = [["home", "Accueil"], ["bar", "Bar"], ["act", "Activités"], ["game", "Jeu"], ["guests", "Invités"]];
const STATUS = { new: "Reçue", preparing: "En préparation", served: "Servie", cancelled: "Annulée" };
const HUES = ["#5b4bdb", "#e8612a", "#1b7ff0", "#e1427a", "#139a72", "#c98a00"];
const CATS = [["eaux", "Eaux"], ["sodas", "Sodas"], ["the", "Thés glacés"], ["twist", "Tourtel Twist · sans alcool"]];
const itemsText = (o) => o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ");
const itemsCount = (o) => o.items.reduce((n, i) => n + i.quantity, 0);
const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000)); return m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : `il y a ${Math.floor(m / 60)} h`; };

/* ---------- Réseau ---------- */
/* Deux modes : GitHub Pages + Supabase (config.js rempli) ou serveur Node (server.js) */
const CFG = window.FETE_CONFIG || {};
const REMOTE = Boolean(CFG.supabaseUrl && CFG.supabaseKey);
async function api(path, body) {
  let res, data;
  try {
    if (REMOTE) {
      res = await fetch(CFG.supabaseUrl.replace(/\/+$/, "") + "/rest/v1/rpc/api", {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: CFG.supabaseKey, ...(CFG.supabaseKey.startsWith("sb_") ? {} : { Authorization: "Bearer " + CFG.supabaseKey }) },
        body: JSON.stringify({ p_path: path.replace(/^\/api\//, ""), p_token: token || null, p_body: body === undefined ? {} : body })
      });
    } else {
      res = await fetch(path.replace(/^\//, ""), {
        method: body === undefined ? "GET" : "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "x-session-token": token } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    }
    data = await res.json().catch(() => ({}));
  } catch { throw new Error("Impossible de joindre le serveur. Vérifie ta connexion."); }
  const failed = !res.ok || (REMOTE && data && data.error);
  if (failed) {
    const status = REMOTE && data?.status ? data.status : res.status;
    if (status === 401 && token && !path.startsWith("/api/login")) { token = ""; store.set("token", ""); }
    throw new Error((REMOTE ? data?.error || data?.message : data?.error) || `Le serveur a répondu une erreur (${res.status}). Réessaie dans un instant.`);
  }
  return data;
}
/* ---------- Notifications de commande (ADMIN, iPhone installé sur l'écran d'accueil) ---------- */
const VAPID_KEY = CFG.vapidKey || "BASlsnCaKHyx0Hs0EpslvTwJ7Er89QJIp4eAkazUF5ClYozTZ_MCk4gAKOyeaMgF5lSBRO3Er_DuQXKxTJcJD8A";
const standalone = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
if (REMOTE && "serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
async function checkPush() {
  let next;
  if (!REMOTE) next = "unsupported";
  else if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) next = standalone() ? "unsupported" : "install";
  else if (Notification.permission === "denied") next = "denied";
  else {
    try { const reg = await navigator.serviceWorker.ready; next = (await reg.pushManager.getSubscription()) ? "on" : "off"; }
    catch { next = "unsupported"; }
  }
  if (next !== pushState) { pushState = next; layerCache = ""; render(); }
}
const keyBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(b64.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
async function togglePush() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const cur = await reg.pushManager.getSubscription();
    if (cur) {
      await api("/api/push/unsubscribe", { endpoint: cur.endpoint }).catch(() => {});
      await cur.unsubscribe(); toast("Notifications désactivées");
    } else {
      if ((await Notification.requestPermission()) !== "granted") { toast("Notifications refusées dans les réglages de l'iPhone.", true); return checkPush(); }
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_KEY) });
      await api("/api/push/subscribe", { sub: sub.toJSON() });
      toast("Notifications activées"); burst(innerWidth / 2, innerHeight / 3, 40);
    }
  } catch (e) { toast("Activation impossible : " + e.message, true); }
  checkPush();
}
async function act(path, body, okMsg, fx) {
  try { await api(path, body); if (okMsg) toast(okMsg); if (fx) burst(fx.x, fx.y, fx.n); }
  catch (e) { toast(e.message, true); }
  await refresh(true);
}
async function refresh(force) {
  try {
    const next = await api("/api/state");
    const json = JSON.stringify(next);
    if (!force && (json === lastJson || editing())) return;
    diff(S, next); lastJson = json; S = next; render();
  } catch { if (!S) { S = { identity: null }; render(); } }
}
const editing = () => { const a = document.activeElement; return a && a.tagName === "INPUT" && !!a.closest("#view"); };
function toast(msg, isErr) {
  const t = $("#toast"); t.textContent = msg; t.className = "show" + (isErr ? " err" : "");
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ""), 3200);
}

/* Événements « magiques » : on compare l'ancien état au nouveau */
function diff(prev, next) {
  if (!prev?.identity || !next?.identity || prev.isAdmin !== next.isAdmin) return;
  const pr = prev.game.currentRound, nr = next.game.currentRound;
  if (next.isAdmin) {
    if (next.orders.length > prev.orders.length) { const o = next.orders[next.orders.length - 1]; toast(`${o.guestName} : ${itemsText(o)}`); }
    return;
  }
  if (pr && nr && pr.id === nr.id && !pr.revealed && nr.revealed) { toast("La réponse est révélée !"); burst(innerWidth / 2, innerHeight / 3, 70); }
  else if (nr && !nr.revealed && (!pr || pr.id !== nr.id)) toast("Nouvelle manche de chanson mystère");
  const was = prev.guests.find((g) => g.id === prev.currentGuestId)?.arrivalOrder;
  const now = next.guests.find((g) => g.id === next.currentGuestId)?.arrivalOrder;
  if (!was && now) { toast(`Bienvenue ! Tu es le n°${now}`); burst(innerWidth / 2, innerHeight / 3, 70); }
  const before = new Map(prev.orders.map((o) => [o.id, o.status]));
  for (const o of next.orders) if (o.status === "served" && before.has(o.id) && before.get(o.id) !== "served") { toast("Ta commande est servie !"); burst(innerWidth / 2, innerHeight * .6, 36); }
}

/* Confettis */
function burst(x, y, n = 28) {
  if (reduce) return;
  const fx = $("#fx"); if (!fx) return;
  const colors = ["#ff5d8f", "#ffb347", "#6c5ce7", "#30d6a3", "#43a0ff", "#ffd36b"];
  for (let k = 0; k < n; k++) {
    const p = document.createElement("i"), w = 6 + Math.random() * 7;
    p.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${Math.random() > .5 ? w : w * 1.8}px;background:${colors[k % colors.length]};${Math.random() > .6 ? "border-radius:50%" : ""}`;
    const ang = Math.random() * Math.PI * 2, v = 60 + Math.random() * 140, dx = Math.cos(ang) * v, up = Math.sin(ang) * v - 80;
    p.animate([
      { transform: "translate(0,0) rotate(0)", opacity: 1 },
      { transform: `translate(${dx * .7}px,${up}px) rotate(${Math.random() * 360}deg)`, opacity: 1, offset: .4 },
      { transform: `translate(${dx}px,${up + 260 + Math.random() * 120}px) rotate(${Math.random() * 720}deg)`, opacity: 0 }
    ], { duration: 1000 + Math.random() * 700, easing: "cubic-bezier(.2,.6,.4,1)" }).onfinish = () => p.remove();
    fx.append(p);
  }
}
const center = (el, n) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, n }; };

/* ---------- Données dérivées ---------- */
const me = () => S.guests.find((g) => g.id === S.currentGuestId);
const nameOf = (id) => S.guests.find((g) => g.id === id)?.name || "?";
const activeOrders = () => S.orders.filter((o) => o.status === "new" || o.status === "preparing");
const cartLines = () => (S?.drinks || []).filter((d) => d.available && qty[d.id]).map((d) => ({ d, q: qty[d.id] }));
const cartCount = () => cartLines().reduce((n, l) => n + l.q, 0);
const time = (iso) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const initial = (n) => esc((n || "?").trim().charAt(0).toUpperCase());
const plural = (n, a, b) => `${n} ${n > 1 ? b : a}`;
const hueOf = (name) => { let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return HUES[h % HUES.length]; };
const go = (id) => {
  if (tab !== id) { dir = TABS.findIndex((t) => t[0] === id) > TABS.findIndex((t) => t[0] === tab) ? 1 : -1; tab = id; edit = false; animate = true; pop = "tab:" + id; store.set("tab", id); }
  sheet = null; render(); window.scrollTo(0, 0);
};

/* ---------- Rendu général ---------- */
function render() {
  const app = $("#app");
  if (!S?.identity) {
    document.body.dataset.mood = "home";
    app.innerHTML = authView(); shellKey = ""; return;
  }
  const key = (S.isAdmin ? "A" : "G") + S.identity.name;
  if (!$(".top") || shellKey !== key) {
    app.innerHTML = `<header class="top"><button class="brand" data-act="tab" data-id="home" aria-label="Accueil">La fête<i></i></button><div class="tools"></div></header>
      <nav class="nav" aria-label="Navigation principale"><div class="nav-in" id="nav"><i class="ind" id="ind"></i><div id="nav-btns"></div></div></nav>
      <main id="view" class="view"></main><div id="cta"></div><div id="layer"></div>`;
    shellKey = key; animate = true; firstNav = true; layerCache = "";
    if (!store.get("guide_seen")) { store.set("guide_seen", "1"); setTimeout(() => { sheet = "guide"; sheetFresh = true; render(); }, 700); }
  }
  document.body.dataset.mood = tab;
  const dark = effTheme() === "dark", name = S.isAdmin ? "Organisateur" : S.identity.name;
  $(".tools").innerHTML = `<button class="tool" data-act="theme" aria-label="${dark ? "Passer au thème clair" : "Passer au thème sombre"}">${icon(dark ? "sun" : "moon")}</button>
    <button class="tool" data-act="guide" aria-label="Aide : comment ça marche">${icon("help")}</button>
    <button class="me" data-act="menu" aria-label="Mon compte" aria-haspopup="dialog">${initial(name)}</button>`;
  const pending = S.isAdmin ? activeOrders().length : 0;
  $("#nav-btns").innerHTML = TABS.map(([id, label]) =>
    `<button class="tab ${pop === "tab:" + id ? "pop" : ""}" data-act="tab" data-id="${id}" ${id === tab ? 'aria-current="page"' : ""}>${navIcon(id)}<span>${label}</span>${id === "bar" && pending ? `<i class="badge">${pending}</i>` : ""}</button>`).join("");
  requestAnimationFrame(placeInd);
  const views = { home: homeView, bar: barView, act: activitiesView, game: gameView, guests: guestsView };
  const v = $("#view"); v.className = "view" + (animate ? " enter" : ""); v.style.setProperty("--dir", dir);
  v.innerHTML = (views[tab] || homeView)();
  animate = false;
  const n = cartCount();
  const em = cartLines().slice(0, 4).map((l) => l.d.emoji).join("");
  $("#cta").innerHTML = tab === "bar" && !S.isAdmin && n && sheet !== "cart" ? `<div class="cta"><button class="btn primary" data-act="cart"><span class="em">${esc(em)}</span><span>Voir ma commande</span><span class="n">${n}</span></button></div>` : "";
  if (sheet === "cart" && !n) sheet = null;
  layerRender();
  pop = "";
}
function placeInd() {
  const a = $(".tab[aria-current=page]"), ind = $("#ind"), nav = $("#nav"); if (!a || !ind) return;
  nav.style.setProperty("--l", a.offsetLeft + "px"); nav.style.setProperty("--w", a.offsetWidth + "px"); nav.style.setProperty("--x", a.offsetLeft + a.offsetWidth / 2 + "px");
  if (firstNav) { firstNav = false; requestAnimationFrame(() => ind.classList.add("ready")); } else ind.classList.add("ready");
}
window.addEventListener("resize", () => requestAnimationFrame(placeInd));

/* ---------- Connexion ---------- */
function authView() {
  const login = authMode === "login", dark = effTheme() === "dark";
  return `<div class="auth-orbs"><i></i><i></i><i></i></div>
    <button class="tool float" data-act="theme" aria-label="${dark ? "Passer au thème clair" : "Passer au thème sombre"}">${icon(dark ? "sun" : "moon")}</button>
    <form class="auth" data-form="auth" autocomplete="off">
    <div class="mark">${icon("cake", "x")}</div>
    <h1>La <em>fête</em></h1><p class="sub">${login ? "Content de te revoir." : "Crée ton compte en quelques secondes."}</p>
    <div class="seg" role="group" aria-label="Mode"><button type="button" data-act="mode" data-id="login" aria-pressed="${login}">Connexion</button><button type="button" data-act="mode" data-id="register" aria-pressed="${!login}">Nouveau compte</button></div>
    ${authError ? `<div class="error" role="alert">${esc(authError)}</div>` : ""}
    <div class="group">
      <label class="cell input"><span class="sr">Prénom</span><input name="name" maxlength="40" required autocapitalize="words" placeholder="Prénom" value="${esc(draft.name || "")}" data-draft="name"></label>
      <label class="cell input"><span class="sr">Code</span><input class="pin" name="pin" type="password" inputmode="numeric" pattern="\\d{4}" maxlength="4" required autocomplete="off" placeholder="${login ? "Code à 4 chiffres" : "Choisis un code à 4 chiffres"}"></label>
    </div>
    <button class="btn primary block" type="submit">${login ? "Entrer" : "Créer mon compte"}</button>
  </form>`;
}

/* ---------- Accueil ---------- */
function homeView() {
  const admin = S.isAdmin, h = new Date().getHours();
  const hi = h >= 5 && h < 18 ? "Bonjour" : "Bonsoir";
  const arrived = S.guests.filter((g) => g.arrivalOrder).length, total = S.guests.length;
  const next = S.activities.find((a) => a.isNext), mine = me(), r = S.game.currentRound;
  const active = activeOrders().length, toVerify = admin ? S.accounts.filter((a) => !a.verified).length : 0;
  let gameState = "Bientôt une nouvelle manche";
  if (admin) gameState = !r || r.revealed ? "Lancer une manche" : plural(r.guessCount, "réponse", "réponses");
  else if (r && !r.revealed) gameState = r.myGuess ? "Réponse envoyée" : "À toi de jouer";
  else if (r && r.revealed) gameState = "Résultat disponible";
  const stack = S.guests.filter((g) => g.arrivalOrder).sort((x, y) => x.arrivalOrder - y.arrivalOrder).slice(0, 5);
  const HUE = ["#6c5ce7", "#ff5d8f", "#ff9a4d", "#19b394", "#3b9cff"];
  const stackHtml = stack.map((g, i) => `<i style="background:${HUE[i % 5]}">${initial(g.name)}</i>`).join("") + (arrived > 5 ? `<i class="more">+${arrived - 5}</i>` : "");
  const tile = (id, label, title, sub, o = {}) => `<button class="tile ${o.wide ? "wide" : ""}" data-mood="${id}" data-act="tab" data-id="${id}">
      <span class="top-row"><span class="ic">${navIcon(id)}</span>${o.alert ? '<i class="dot"></i>' : ""}<span class="arrow">${icon("arrow")}</span></span>
      <svg class="ghost" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[id]}"/></svg>
      <span class="push"><em class="lbl">${label}</em><b>${title}</b><small>${esc(sub)}</small></span></button>`;
  const date = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  return `<div class="head"><div><span class="kicker">${esc(date)}</span><h1>${hi},<br><em>${admin ? "organisateur" : esc(S.identity.name)}</em></h1><p class="sub">${admin ? "Voici où en est la soirée." : "Tout ce qu'il faut pour la soirée, au même endroit."}</p></div></div>
    <section class="hero"><i class="orb o1"></i><i class="orb o2"></i><i class="orb o3"></i><i class="sweep"></i>
      <i class="spark" style="top:18%;left:58%"></i><i class="spark" style="top:62%;left:78%;animation-delay:-1.2s"></i><i class="spark" style="top:30%;left:88%;animation-delay:-2.2s"></i><i class="spark" style="top:78%;left:42%;animation-delay:-.6s"></i>
      <span class="eyebrow">${next ? "Prochaine activité" : "Au programme"}</span>
      <h2>${next ? esc(next.title) : "À choisir <em>ensemble</em>"}</h2>
      <p>${next ? "C'est la suite du programme." : "Le programme se décide par vote."}</p>
      <div class="foot-row"><div class="stack">${stackHtml}<small>${arrived} / ${total}${mine?.arrivalOrder ? " · tu es le n°" + mine.arrivalOrder : ""}</small></div>
        <button class="hero-link" data-act="tab" data-id="act">${admin ? "Gérer" : "Voter"} ${icon("arrow")}</button></div></section>
    <div class="tiles">
      ${tile("bar", "Bar", admin ? "Servir" : "Commander", admin ? (active ? plural(active, "commande à traiter", "commandes à traiter") : "Aucune commande en attente") : (active ? plural(active, "commande en cours", "commandes en cours") : "Une boisson, on te la sert"), { wide: true, alert: admin && active })}
      ${tile("act", "Activités", admin ? "Programmer" : "Voter", next ? "Prochaine : " + next.title : "Choisis la suite")}
      ${tile("game", "Jeu", admin ? "Animer" : "Jouer", gameState, { alert: !admin && r && !r.revealed && !r.myGuess })}
      ${tile("guests", "Invités", admin ? "Accueillir" : "Qui est là", `${arrived} arrivé${arrived > 1 ? "s" : ""} sur ${total}` + (toVerify ? ` · ${toVerify} à vérifier` : ""), { wide: true })}
    </div>
    <button class="help-link" data-act="guide">${icon("help")} Comment ça marche ?</button>`;
}

/* ---------- Bar ---------- */
function drinkCard(d) {
  const q = qty[d.id] || 0;
  let ctl;
  if (!d.available) ctl = '<span class="chip off-chip">Épuisé</span>';
  else if (!q) ctl = `<button class="add-wide" data-act="qty" data-id="${d.id}" data-d="1" aria-label="Ajouter ${esc(d.name)}">+ Ajouter</button>`;
  else ctl = `<div class="stepper ${pop === "q:" + d.id ? "bump" : ""}"><button class="round" data-act="qty" data-id="${d.id}" data-d="-1" aria-label="Retirer : ${esc(d.name)}">−</button><output>${q}</output><button class="round" data-act="qty" data-id="${d.id}" data-d="1" aria-label="Ajouter : ${esc(d.name)}" ${q >= 10 ? "disabled" : ""}>+</button></div>`;
  return `<div class="drink ${d.available ? "" : "off"} ${q ? "has" : ""}" style="--c1:${d.c1};--c2:${d.c2}">
    <span class="em" aria-hidden="true">${esc(d.emoji)}</span>${q ? `<i class="qb">${q}</i>` : ""}
    <div class="nm"><b>${esc(d.name)}</b><small>${esc(d.detail)}</small></div>${ctl}</div>`;
}
const steps3 = (s) => { const n = s === "preparing" ? 1 : 0; return `<div class="steps3">${[0, 1, 2].map((k) => `<i class="${k <= n ? "on" : ""}"></i>`).join("")}</div><div class="lbls">${["Reçue", "En préparation", "Prête"].map((l, k) => `<span class="${k <= n ? "on" : ""}">${l}</span>`).join("")}</div>`; };
function barView() {
  return S.isAdmin ? barAdmin() : barGuest();
}
function barGuest() {
  const mine = S.orders.slice().reverse();
  const live = mine.filter((o) => o.status === "new" || o.status === "preparing").reverse();
  const past = mine.filter((o) => !live.includes(o)).slice(0, 5);
  const menu = CATS.map(([id, label]) => { const list = S.drinks.filter((d) => d.cat === id); return list.length ? `<section class="section"><h2>${label}</h2><div class="drinks">${list.map(drinkCard).join("")}</div></section>` : ""; }).join("");
  const tracker = live.map((o) => `<div class="track"><div class="tk-head"><b>Ma commande</b><small>${time(o.createdAt)}</small></div><p>${esc(itemsText(o))}</p>${steps3(o.status)}</div>`).join("");
  const hist = past.length ? `<section class="section"><h2>Mes dernières commandes</h2><div class="group">${past.map((o) => `<div class="cell"><div class="grow"><b>${esc(itemsText(o))}</b><small>${time(o.createdAt)} · ${STATUS[o.status] === "Servie" ? "Servie" : STATUS[o.status]}</small></div><button class="btn tint sm" data-act="reorder" data-id="${o.id}">Recommander</button></div>`).join("")}</div></section>` : "";
  return `<div class="head"><div><span class="kicker">Commande</span><h1>Le <em>bar</em></h1><p class="sub">Choisis tes boissons, puis envoie ta commande. On te l'apporte.</p></div></div>
    ${tracker}${menu}${hist}`;
}
function barAdmin() {
  const live = S.orders.filter((o) => o.status === "new" || o.status === "preparing");
  const done = S.orders.filter((o) => !live.includes(o)).slice(-10).reverse();
  const tally = {};
  for (const o of live) for (const i of o.items) tally[i.name] = { q: (tally[i.name]?.q || 0) + i.quantity, e: i.emoji };
  const tallyHtml = Object.keys(tally).length ? `<section class="section"><h2>À préparer au total</h2><div class="tally">${Object.entries(tally).sort((x, y) => y[1].q - x[1].q).map(([n, v]) => `<span class="chip big">${esc(v.e)} ${v.q} × ${esc(n)}</span>`).join("")}</div></section>` : "";
  const ticket = (o) => `<div class="ticket ${o.status}"><div class="tk-head"><b>${esc(o.guestName)}</b><small>${time(o.createdAt)} · ${ago(o.createdAt)}</small>${o.status === "preparing" ? '<span class="chip preparing">En préparation</span>' : '<span class="chip new">Nouvelle</span>'}</div>
      <div class="tk-lines">${o.items.map((i) => `<div><span class="e">${esc(i.emoji || "")}</span><b>${i.quantity} ×</b> ${esc(i.name)}</div>`).join("")}</div>
      <div class="actions">${o.status === "new" ? `<button class="btn tint sm" data-act="status" data-id="${o.id}" data-s="preparing">Préparer</button>` : ""}<button class="btn ok sm" data-act="status" data-id="${o.id}" data-s="served">Servie</button><button class="btn plain danger sm" data-act="status" data-id="${o.id}" data-s="cancelled" aria-label="Annuler la commande">Annuler</button></div></div>`;
  const liveHtml = live.length ? `<section class="section"><h2>À servir · ${live.length}</h2><div class="tickets">${live.map(ticket).join("")}</div></section>` : `<div class="group"><div class="empty">Aucune commande en attente.</div></div>`;
  const doneHtml = done.length ? `<section class="section"><h2>Terminées</h2><div class="group">${done.map((o) => `<div class="cell"><div class="grow"><b>${esc(o.guestName)}</b><small>${esc(itemsText(o))} · ${time(o.createdAt)}</small></div><span class="chip ${o.status}">${STATUS[o.status] || o.status}</span></div>`).join("")}</div></section>` : "";
  const stock = CATS.map(([id, label]) => { const list = S.drinks.filter((d) => d.cat === id); return list.length ? `<div class="stock-cat"><small>${label}</small><div class="group">${list.map((d) => `<div class="cell" style="min-height:52px"><span class="e">${esc(d.emoji)}</span><div class="grow"><b>${esc(d.name)}</b></div><button class="switch" role="switch" aria-checked="${d.available}" aria-label="${esc(d.name)} disponible" data-act="stock" data-id="${d.id}" data-on="${!d.available}"></button></div>`).join("")}</div></div>` : ""; }).join("");
  return `<div class="head"><div><span class="kicker">Gestion du bar</span><h1>Le <em>bar</em></h1><p class="sub">Les commandes arrivent ici, de la plus ancienne à la plus récente.</p></div></div>
    ${tallyHtml}${liveHtml}${doneHtml}
    <section class="section"><h2>Stock des boissons</h2><div class="stock">${stock}</div></section>`;
}

/* ---------- Activités ---------- */
function activitiesView() {
  const admin = S.isAdmin, total = Math.max(1, S.activities.reduce((n, a) => n + a.votes, 0));
  const sorted = S.activities.slice().sort((a, b) => b.votes - a.votes);
  const rows = sorted.map((a) => `<div class="cell col" style="--m:${HUES[S.activities.indexOf(a) % HUES.length]}"><button class="vote-btn" data-act="vote" data-id="${a.id}" aria-pressed="${a.voted}">
      <span class="radio ${a.voted ? "on" : ""} ${pop === "v:" + a.id ? "pop" : ""}"></span><span class="grow"><b>${esc(a.title)}</b><small>${plural(a.votes, "vote", "votes")}</small></span>${a.isNext ? '<span class="chip ok">Prochaine</span>' : ""}</button>
      <div class="meter"><i style="width:${Math.round((a.votes / total) * 100)}%"></i></div>
      ${edit ? `<div class="actions"><button class="btn plain" data-act="next" data-id="${a.id}" ${a.isNext ? "disabled" : ""}>Choisir comme prochaine</button><button class="btn plain danger" data-act="delact" data-id="${a.id}">Supprimer</button></div>` : ""}</div>`).join("");
  return `<div class="head"><div><span class="kicker">Vote en direct</span><h1>Les <em>activités</em></h1><p class="sub">Touche une activité pour voter. Un seul vote par personne, modifiable.</p></div>${admin ? `<button class="btn plain" data-act="edit">${edit ? "Terminé" : "Modifier"}</button>` : ""}</div>
    <div class="group">${rows || `<div class="empty">${admin ? "Ajoute une première activité avec « Modifier »." : "Aucune activité proposée pour le moment."}</div>`}</div>
    ${admin && edit ? `<form class="group" data-form="addact"><div class="cell input"><input name="title" maxlength="80" required placeholder="Nouvelle activité" aria-label="Nouvelle activité"><button class="btn tint sm" type="submit">Ajouter</button></div></form>` : ""}`;
}

/* ---------- Jeu ---------- */
function picker(key, selected, exceptId) {
  const list = S.guests.filter((g) => g.id !== exceptId);
  if (!list.length) return '<div class="group"><div class="empty">Aucun invité pour le moment.</div></div>';
  return `<div class="group" role="radiogroup">${list.map((g) => `<div class="cell" style="--m:${hueOf(g.name)}"><button type="button" class="pick" role="radio" aria-checked="${g.id === selected}" data-act="pick" data-k="${key}" data-v="${esc(g.id)}"><span class="avatar">${initial(g.name)}</span><span class="grow"><b>${esc(g.name)}</b></span><span class="radio ${g.id === selected ? "on" : ""} ${pop === "p:" + g.id ? "pop" : ""}"></span></button></div>`).join("")}</div>`;
}
function resultView(r, past) {
  const right = r.guesses.filter((g) => g.answerGuestId === r.answerGuestId).length;
  return `<section class="stage"><span class="chip">${past ? "Manche précédente" : "Résultat"}</span><div class="big">${esc(r.answerName)}</div>
      <div class="quote">${esc(r.reason)}</div>
      <small>${r.guesses.length ? `${plural(right, "bonne réponse", "bonnes réponses")} sur ${r.guesses.length}` : "Personne n'a répondu."}</small></section>
    ${r.guesses.length ? `<div class="group">${r.guesses.map((g) => { const ok = g.answerGuestId === r.answerGuestId;
      return `<div class="cell" style="--m:${hueOf(g.guestName)}"><span class="avatar">${initial(g.guestName)}</span><div class="grow"><b>${esc(g.guestName)}</b><small>${esc(nameOf(g.answerGuestId))}${g.reason ? " · " + esc(g.reason) : ""}</small></div>${ok ? '<span class="win">Bonne réponse</span>' : ""}</div>`; }).join("")}</div>` : ""}`;
}
const eq = '<span class="eq" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>';
function gameView() {
  const r = S.game.currentRound, admin = S.isAdmin;
  const past = S.game.history.filter((h) => !r || h.id !== r.id).slice().reverse();
  let sub = "", body = "";
  if (admin) {
    if (r && !r.revealed) {
      sub = "Une manche est en cours : les invités répondent.";
      body = `<section class="stage">${eq}<span class="chip">${plural(r.guessCount, "réponse", "réponses")}</span><div class="big">${esc(r.answerName)}</div><div class="quote">${esc(r.reason)}</div></section>
        ${r.guesses.length ? `<div class="group">${r.guesses.map((g) => `<div class="cell" style="--m:${hueOf(g.guestName)}"><span class="avatar">${initial(g.guestName)}</span><div class="grow"><b>${esc(g.guestName)}</b><small>${esc(nameOf(g.answerGuestId))}</small></div></div>`).join("")}</div>` : ""}
        <button class="btn primary block" data-act="reveal">Révéler la réponse</button>`;
    } else {
      sub = "Choisis la bonne réponse et un indice, puis lance la manche.";
      body = `${r ? resultView(r) : ""}<form data-form="start" style="display:contents">
        <section class="section"><h2>Qui est la bonne réponse ?</h2>${picker("startWho", draft.startWho)}</section>
        <section class="section"><h2>Indice</h2><div class="group"><label class="cell input"><span class="sr">Association</span><input name="reason" maxlength="240" required placeholder="Ex. Il chante toujours sous la douche" value="${esc(draft.startReason || "")}" data-draft="startReason"></label></div></section>
        <button class="btn primary block" type="submit">Lancer la manche</button></form>`;
    }
  } else if (!r) {
    sub = "Devine qui se cache derrière chaque morceau.";
    body = `<section class="stage">${eq}<div class="big">Bientôt</div><small>La prochaine manche démarre dès que l'organisateur la lance.</small></section>`;
  } else if (r.revealed) {
    sub = "La manche est terminée."; body = resultView(r);
  } else {
    const mine = r.myGuess, sel = draft.guessWho ?? mine?.answerGuestId ?? "";
    sub = "Choisis la personne, puis valide.";
    body = `<form data-form="guess" style="display:contents"><section class="section"><h2>Qui est-ce ? · ${plural(r.guessCount, "réponse reçue", "réponses reçues")}</h2>${picker("guessWho", sel, S.currentGuestId)}</section>
      <section class="section"><h2>Pourquoi ? (facultatif)</h2><div class="group"><label class="cell input"><span class="sr">Raison</span><input name="reason" maxlength="240" placeholder="Ton indice" value="${esc(draft.guessReason ?? mine?.reason ?? "")}" data-draft="guessReason"></label></div></section>
      <button class="btn primary block" type="submit">${mine ? "Modifier ma réponse" : "Valider"}</button>
      ${mine ? `<p class="foot">Réponse enregistrée : ${esc(nameOf(mine.answerGuestId))}. Tu peux la changer tant que la manche est ouverte.</p>` : ""}</form>`;
  }
  return `<div class="head"><div><span class="kicker">Jeu de la soirée</span><h1>Chanson <em>mystère</em></h1><p class="sub">${sub}</p></div></div>${body}
    ${past.length ? `<section class="section"><h2>Manches passées</h2>${past.map((h) => resultView(h, true)).join("")}</section>` : ""}`;
}

/* ---------- Invités ---------- */
function guestsView() {
  const admin = S.isAdmin, seg = admin ? guestsSeg : "arrivals";
  const arrived = S.guests.filter((g) => g.arrivalOrder).sort((a, b) => a.arrivalOrder - b.arrivalOrder);
  const waiting = S.guests.filter((g) => !g.arrivalOrder);
  const head = `<div class="head"><div><span class="kicker">Qui est là</span><h1>Les <em>invités</em></h1><p class="sub">${arrived.length} arrivé${arrived.length > 1 ? "s" : ""} sur ${S.guests.length}${admin ? ". Touche « Arrivé » quand quelqu'un entre." : ""}</p></div></div>
    ${admin ? `<div class="seg" role="group"><button data-act="seg" data-id="arrivals" aria-pressed="${seg === "arrivals"}">Arrivées</button><button data-act="seg" data-id="accounts" aria-pressed="${seg === "accounts"}">Comptes</button></div>` : ""}`;
  if (seg === "accounts") {
    const rows = S.accounts.map((a) => `<div class="cell" style="--m:${hueOf(a.name)}"><span class="avatar">${initial(a.name)}</span><div class="grow"><b>${esc(a.name)}</b><small>${a.legacy ? "Ancien compte sans code · " : ""}${a.verified ? "Vérifié" : "Non vérifié"}</small></div>
      <button class="btn ${a.verified ? "plain" : "ok"} sm" data-act="verify" data-id="${a.id}" data-v="${!a.verified}">${a.verified ? "Retirer" : "Vérifier"}</button>
      <button class="btn plain danger sm" data-act="delacc" data-id="${a.id}" data-name="${esc(a.name)}" aria-label="Supprimer ${esc(a.name)}">Supprimer</button></div>`).join("");
    return `${head}<div class="group">${rows || '<div class="empty">Aucun compte.</div>'}</div><p class="foot">Vérifie les personnes que tu reconnais, supprime les autres.</p>`;
  }
  const row = (g, i) => `<div class="cell" style="--m:${hueOf(g.name)}"><span class="avatar ${g.arrivalOrder ? "rank" : ""}">${g.arrivalOrder || initial(g.name)}</span><div class="grow"><b>${esc(g.name)}</b>${g.id === S.currentGuestId ? "<small>Toi</small>" : ""}</div>
    ${admin ? (g.arrivalOrder
      ? `<button class="round" data-act="arr" data-id="${g.id}" data-d="up" aria-label="Monter" ${i === 0 ? "disabled" : ""}>↑</button><button class="round" data-act="arr" data-id="${g.id}" data-d="down" aria-label="Descendre" ${i === arrived.length - 1 ? "disabled" : ""}>↓</button>`
      : `<button class="btn tint sm" data-act="arr" data-id="${g.id}" data-d="add">Arrivé</button>`) : ""}</div>`;
  return `${head}
    <section class="section"><h2>Dans l'ordre d'arrivée</h2><div class="group">${arrived.length ? arrived.map(row).join("") : '<div class="empty">Personne n\'est encore arrivé.</div>'}</div></section>
    ${waiting.length ? `<section class="section"><h2>Pas encore là</h2><div class="group">${waiting.map(row).join("")}</div></section>` : ""}`;
}

/* ---------- Guide et menu compte ---------- */
function guideHtml(fresh) {
  const admin = S.isAdmin;
  const steps = admin
    ? [["bar", "Bar", "Coupe une boisson en rupture avec l'interrupteur, prépare puis sers les commandes."], ["act", "Activités", "Touche « Modifier » pour proposer des activités et choisir la prochaine."], ["game", "Jeu", "Lance une manche : choisis la bonne réponse et un indice, puis révèle."], ["guests", "Invités", "Touche « Arrivé » à l'entrée de chacun. Vérifie les comptes dans l'onglet Comptes."]]
    : [["bar", "Bar", "Ajoute tes boissons avec +, puis touche Commander. Tu es prévenu quand c'est servi."], ["act", "Activités", "Vote pour ce que tu veux faire ensuite. Tu peux changer d'avis."], ["game", "Jeu", "Devine qui se cache derrière chaque morceau mystère."], ["guests", "Invités", "Vois qui est arrivé, et dans quel ordre."]];
  return `<div class="scrim ${fresh ? "in" : ""}" data-act="close"></div><div class="sheet ${fresh ? "in" : ""}" role="dialog" aria-label="Comment ça marche"><div class="grab"></div>
    <h2>Comment ça <em>marche</em> ?</h2><p class="lead">${admin ? "Quatre espaces pour mener la soirée." : "Quatre espaces, un seul site."} Ils sont dans la barre ${innerWidth >= 820 ? "du haut" : "du bas"}.</p>
    ${steps.map(([id, t, d]) => `<div class="step" data-mood="${id}"><span class="ic">${navIcon(id)}</span><div><b>${t}</b><p>${d}</p></div></div>`).join("")}
    <button class="btn primary block" data-act="close" style="margin-top:14px">C'est parti</button></div>`;
}
function pwForm() {
  return `<form class="pwform" data-form="pw" autocomplete="off">
    ${pwError ? `<div class="error" role="alert">${esc(pwError)}</div>` : ""}
    <div class="group">
      <label class="cell input"><span class="sr">Code actuel</span><input name="current" type="password" inputmode="numeric" pattern="\\d{4}" maxlength="4" required placeholder="Code actuel"></label>
      <label class="cell input"><span class="sr">Nouveau code</span><input name="next" type="password" inputmode="numeric" pattern="\\d{4}" maxlength="4" required placeholder="Nouveau code à 4 chiffres"></label>
    </div>
    <div class="row2"><button class="btn" type="button" data-act="pwcancel">Annuler</button><button class="btn primary" type="submit">Enregistrer</button></div>
  </form>`;
}
function pushItem() {
  if (pushState === "unsupported" || !pushState) return "";
  if (pushState === "install") return `<div class="menu-note">${icon("bell")} <span>Pour recevoir les commandes en notification : dans Safari, touche Partager → « Sur l'écran d'accueil », puis ouvre l'app depuis l'écran d'accueil.</span></div>`;
  if (pushState === "denied") return `<div class="menu-note">${icon("bell")} <span>Notifications bloquées : réglages de l'iPhone → Notifications → La fête.</span></div>`;
  return `<div class="menu-item switchrow" data-act="push" role="button" tabindex="0">${icon("bell")} <span class="grow">Notifications</span><button class="switch" role="switch" aria-checked="${pushState === "on"}" aria-label="Notifications de commande" tabindex="-1"></button></div>`;
}
function cartHtml(fresh) {
  const lines = cartLines(), n = cartCount();
  return `<div class="scrim ${fresh ? "in" : ""}" data-act="close"></div><div class="sheet ${fresh ? "in" : ""}" role="dialog" aria-label="Ma commande"><div class="grab"></div>
    <h2>Ma <em>commande</em></h2><p class="lead">${plural(n, "verre", "verres")} · à apporter à ta place</p>
    <div class="cartlines">${lines.map(({ d, q }) => `<div class="cartline" style="--c1:${d.c1};--c2:${d.c2}"><span class="em">${esc(d.emoji)}</span><b class="grow">${esc(d.name)}</b><div class="stepper"><button class="round" data-act="qty" data-id="${d.id}" data-d="-1" aria-label="Retirer : ${esc(d.name)}">−</button><output>${q}</output><button class="round" data-act="qty" data-id="${d.id}" data-d="1" aria-label="Ajouter : ${esc(d.name)}" ${q >= 10 ? "disabled" : ""}>+</button></div></div>`).join("")}</div>
    <button class="btn primary block" data-act="send" style="margin-top:14px">Envoyer la commande</button>
    <button class="btn plain block danger" data-act="clearcart" style="margin-top:4px">Vider le panier</button></div>`;
}
function menuHtml(fresh) {
  const admin = S.isAdmin, name = admin ? "Organisateur" : S.identity.name;
  return `<div class="scrim ${fresh ? "in" : ""}" data-act="close" style="background:transparent;-webkit-backdrop-filter:none;backdrop-filter:none"></div>
    <div class="menu ${fresh ? "in" : ""}" role="dialog" aria-label="Mon compte">
      <div class="who-row"><span class="avatar big" style="--m:${hueOf(name)}">${initial(name)}</span><div><b>${esc(name)}</b><small>${admin ? "Mode organisateur" : "Invité"}</small></div></div>
      <div class="menu-label">Apparence</div>
      <div class="seg" role="group" aria-label="Thème">${[["light", "Clair"], ["dark", "Sombre"], ["auto", "Auto"]].map(([v, l]) => `<button data-act="settheme" data-v="${v}" aria-pressed="${theme === v}">${l}</button>`).join("")}</div>
      <hr>${admin ? pushItem() : ""}${pw ? pwForm() : `<button class="menu-item" data-act="pw">${icon("lock")} Changer mon code</button>`}
      <button class="menu-item" data-act="guide">${icon("help")} Comment ça marche</button>
      <button class="menu-item danger" data-act="logout">${icon("out")} Se déconnecter</button></div>`;
}
function layerRender() {
  const layer = $("#layer"); if (!layer) return;
  if (!sheet) { if (layerCache) { layer.innerHTML = ""; layerCache = ""; } return; }
  const html = sheet === "guide" ? guideHtml(sheetFresh) : sheet === "cart" ? cartHtml(sheetFresh) : menuHtml(sheetFresh);
  if (html !== layerCache) { layer.innerHTML = html; layerCache = html; }
  sheetFresh = false;
}
const openLayer = (name) => { sheet = name; sheetFresh = true; layerCache = ""; render(); };
const closeLayer = () => { sheet = null; pw = false; pwError = ""; render(); };

/* ---------- Événements ---------- */
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]"); if (!b || b.disabled) return;
  const id = b.dataset.id, a = b.dataset.act;
  if (a === "tab") go(id);
  else if (a === "push") togglePush();
  else if (a === "pw") { pw = true; pwError = ""; layerCache = ""; render(); }
  else if (a === "pwcancel") { pw = false; pwError = ""; layerCache = ""; render(); }
  else if (a === "mode") { authMode = id; authError = ""; render(); }
  else if (a === "seg") { guestsSeg = id; animate = true; dir = id === "accounts" ? 1 : -1; render(); }
  else if (a === "edit") { edit = !edit; render(); }
  else if (a === "pick") { draft[b.dataset.k] = b.dataset.v; pop = "p:" + b.dataset.v; render(); }
  else if (a === "theme") { theme = effTheme() === "dark" ? "light" : "dark"; store.set("theme", theme); applyTheme(); render(); }
  else if (a === "settheme") { theme = b.dataset.v; store.set("theme", theme); applyTheme(); render(); }
  else if (a === "guide") openLayer("guide");
  else if (a === "menu") { if (sheet !== "menu" && S.isAdmin) checkPush(); sheet === "menu" ? closeLayer() : openLayer("menu"); }
  else if (a === "close") closeLayer();
  else if (a === "logout") { sheet = null; api("/api/logout", {}).catch(() => {}).finally(() => { token = ""; store.set("token", ""); S = { identity: null }; lastJson = ""; layerCache = ""; render(); }); }
  else if (a === "qty") { qty[id] = Math.min(10, Math.max(0, (qty[id] || 0) + Number(b.dataset.d))); if (!qty[id]) delete qty[id]; saveCart(); pop = "q:" + id; layerCache = ""; render(); }
  else if (a === "cart") openLayer("cart");
  else if (a === "send") sendOrder(b);
  else if (a === "clearcart") { for (const k of Object.keys(qty)) delete qty[k]; saveCart(); closeLayer(); }
  else if (a === "reorder") { const o = S.orders.find((x) => x.id === id); if (o) { let skipped = 0; for (const i of o.items) { const d = S.drinks.find((x) => x.id === i.drinkId); if (d?.available) qty[d.id] = Math.min(10, (qty[d.id] || 0) + i.quantity); else skipped++; } saveCart(); toast(skipped ? "Ajouté, sauf les boissons épuisées ou retirées." : "Ajouté à ta commande"); render(); } }
  else if (a === "stock") act("/api/drink-stock", { drinkId: id, available: b.dataset.on === "true" });
  else if (a === "status") act("/api/order-status", { orderId: id, status: b.dataset.s }, null, b.dataset.s === "served" ? center(b, 18) : null);
  else if (a === "vote") { pop = "v:" + id; act("/api/activity/vote", { activityId: id }, "Vote enregistré", center(b, 22)); }
  else if (a === "next") act("/api/activity/next", { activityId: id }, "Prochaine activité choisie", center(b, 30));
  else if (a === "delact") { if (confirm("Supprimer cette activité ?")) act("/api/activity/delete", { activityId: id }); }
  else if (a === "reveal") act("/api/game/reveal", {}, "Réponse révélée", { x: innerWidth / 2, y: innerHeight / 3, n: 70 });
  else if (a === "arr") act("/api/account/arrival-order", { accountId: id, direction: b.dataset.d }, null, b.dataset.d === "add" ? center(b, 22) : null);
  else if (a === "verify") act("/api/account/verify", { accountId: id, verified: b.dataset.v === "true" });
  else if (a === "delacc") { if (confirm(`Supprimer le compte de ${b.dataset.name} ?`)) act("/api/account/delete", { accountId: id }, "Compte supprimé"); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sheet) closeLayer(); });

async function sendOrder(btn) {
  const items = cartLines().map((l) => ({ drinkId: l.d.id, quantity: l.q }));
  if (!items.length) return;
  const fx = center(btn, 50);
  btn.disabled = true;
  try {
    await api("/api/order", { items });
    for (const k of Object.keys(qty)) delete qty[k];
    saveCart(); sheet = null;
    toast("Commande envoyée. On arrive !"); burst(fx.x, fx.y, fx.n);
  } catch (e) { toast(e.message, true); btn.disabled = false; }
  await refresh(true);
}

document.addEventListener("input", (e) => { const k = e.target.dataset?.draft; if (k) draft[k] = e.target.value; });

document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, kind = f.dataset.form, v = Object.fromEntries(new FormData(f));
  const btn = f.querySelector("[type=submit]");
  if (kind === "auth") {
    authError = "";
    try {
      const r = await api(authMode === "login" ? "/api/login" : "/api/register", { name: v.name.trim(), pin: v.pin });
      token = r.token; store.set("token", token); delete draft.name; animate = true; tab = "home"; await refresh(true);
    } catch (err) { authError = err.message; render(); }
  } else if (kind === "pw") {
    try {
      await api("/api/account/password", { current: v.current, next: v.next });
      pw = false; pwError = ""; layerCache = ""; toast("Code modifié"); render();
    } catch (err) { pwError = err.message; layerCache = ""; render(); }
  } else if (kind === "addact") { f.reset(); act("/api/activity/add", { title: v.title }, "Activité ajoutée"); }
  else if (kind === "start") {
    if (!draft.startWho) { toast("Choisis la bonne réponse.", true); return; }
    const who = draft.startWho, fx = center(btn, 26); draft.startWho = draft.startReason = "";
    act("/api/game/start", { answerGuestId: who, reason: v.reason }, "Manche lancée", fx);
  } else if (kind === "guess") {
    const who = draft.guessWho ?? S.game.currentRound?.myGuess?.answerGuestId;
    if (!who) { toast("Choisis un invité.", true); return; }
    const fx = center(btn, 22); delete draft.guessWho; delete draft.guessReason;
    act("/api/game/guess", { answerGuestId: who, reason: v.reason || "" }, "Réponse enregistrée", fx);
  }
});

/* Reflet lumineux et légère inclinaison des tuiles (souris uniquement) */
if (matchMedia("(hover:hover) and (pointer:fine)").matches && !reduce) {
  document.addEventListener("pointermove", (e) => {
    const t = e.target.closest?.(".tile"); if (!t) return;
    const r = t.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    t.style.setProperty("--mx", x * 100 + "%"); t.style.setProperty("--my", y * 100 + "%");
    t.style.setProperty("--ry", (x - .5) * 7 + "deg"); t.style.setProperty("--rx", (.5 - y) * 7 + "deg");
  });
  document.addEventListener("pointerout", (e) => { const t = e.target.closest?.(".tile"); if (t && !t.contains(e.relatedTarget)) { t.style.removeProperty("--rx"); t.style.removeProperty("--ry"); } });
}

document.body.insertAdjacentHTML("beforeend", '<div id="fx" aria-hidden="true"></div>');
refresh(true);
setInterval(() => { if (!document.hidden && S?.identity) refresh(); }, 4000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
