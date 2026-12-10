"use strict";
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get: (k) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } },
  set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} }
};

let token = store.get("token");
let tab = store.get("tab") || "bar";
let S = null;            // état renvoyé par /api/state
let lastJson = "";
let authMode = "login";
let authError = "";
const qty = {};          // quantités choisies au bar
const draft = {};        // contenus de formulaires conservés entre deux rendus

const STATUS = { new: "Reçue", preparing: "En préparation", served: "Servie", cancelled: "Annulée" };

/* ---------- Réseau ---------- */
async function api(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", ...(token ? { "x-session-token": token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith("/api/login")) { token = ""; store.set("token", ""); }
    throw new Error(data.error || "Une erreur est survenue.");
  }
  return data;
}
async function act(path, body, okMsg) {
  try { await api(path, body); if (okMsg) toast(okMsg); await refresh(true); }
  catch (e) { toast(e.message, true); await refresh(true); }
}
async function refresh(force) {
  try {
    const next = await api("/api/state");
    const json = JSON.stringify(next);
    if (!force && json === lastJson) return;
    if (!force && editing()) return;
    lastJson = json; S = next; render();
  } catch (e) { if (!S) { S = { identity: null }; render(); } }
}
const editing = () => { const a = document.activeElement; return a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && !!a.closest("main"); };

function toast(msg, isErr) {
  const t = $("#toast"); t.textContent = msg; t.className = "show" + (isErr ? " err" : "");
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ""), 2800);
}

/* ---------- Rendu ---------- */
function render() {
  const app = $("#app");
  if (!S?.identity) { app.innerHTML = authView(); return; }
  const admin = S.isAdmin;
  const tabs = [["bar", "🍹", "Bar"], ["activites", "🗳️", "Activités"], ["jeu", "🎵", "Jeu"], ["arrivees", "🎉", "Arrivées"]];
  if (admin) tabs.push(["comptes", "👥", "Comptes"]);
  if (!tabs.some((t) => t[0] === tab)) tab = "bar";
  const pending = admin ? S.orders.filter((o) => o.status === "new" || o.status === "preparing").length : 0;
  const views = { bar: barView, activites: activitiesView, jeu: gameView, arrivees: arrivalsView, comptes: accountsView };
  app.innerHTML = `<div class="shell">
    <header class="top"><div class="hello">${admin ? "Organisateur" : esc(S.identity.name)}<small>${admin ? "Mode ADMIN" : "Bonne soirée 🎈"}</small></div>
      <button class="btn small ghost" data-act="logout">Quitter</button></header>
    <main>${views[tab]()}</main>
    <nav class="nav"><div class="nav-in">${tabs.map(([id, ic, label]) =>
      `<button class="tab" data-act="tab" data-id="${id}" ${id === tab ? 'aria-current="page"' : ""}><span aria-hidden="true">${ic}</span>${label}${id === "bar" && pending ? `<i class="badge">${pending}</i>` : ""}</button>`).join("")}</div></nav>
  </div>`;
}

function authView() {
  const login = authMode === "login";
  return `<form class="auth" data-form="auth" autocomplete="off">
    <div class="logo" aria-hidden="true">🎂</div><h1>La fête</h1>
    <p class="sub">${login ? "Content de te revoir !" : "Crée ton compte en 10 secondes."}</p>
    <div class="seg" role="group"><button type="button" data-act="mode" data-id="login" aria-pressed="${login}">Connexion</button><button type="button" data-act="mode" data-id="register" aria-pressed="${!login}">Nouveau compte</button></div>
    ${authError ? `<div class="error" role="alert">${esc(authError)}</div>` : ""}
    <div class="field"><label for="a-name">Ton prénom</label><input id="a-name" name="name" maxlength="40" required autocapitalize="words" value="${esc(draft.name || "")}" data-draft="name"></div>
    <div class="field"><label for="a-pin">Code à 4 chiffres</label><input id="a-pin" class="pin" name="pin" inputmode="numeric" pattern="\\d{4}" maxlength="4" required type="password" autocomplete="off" placeholder="••••"></div>
    <button class="btn primary block" type="submit">${login ? "Entrer" : "Créer mon compte"}</button>
  </form>`;
}

/* Bar */
function barView() {
  const admin = S.isAdmin;
  const drinks = S.drinks.map((d) => {
    const q = qty[d.id] || 1;
    const controls = admin
      ? `<button class="btn small block" data-act="stock" data-id="${d.id}" data-on="${!d.available}">${d.available ? "Mettre en rupture" : "Remettre en stock"}</button>`
      : d.available
        ? `<div class="stepper"><button class="icon-btn" data-act="qty" data-id="${d.id}" data-d="-1" aria-label="Moins">−</button><output>${q}</output><button class="icon-btn" data-act="qty" data-id="${d.id}" data-d="1" aria-label="Plus">+</button></div>
           <button class="btn primary small block" data-act="order" data-id="${d.id}">Commander</button>`
        : `<span class="chip">Rupture</span>`;
    return `<div class="drink ${d.available ? "" : "off"}"><span class="em" aria-hidden="true">${esc(d.emoji)}</span><b>${esc(d.name)}</b><small>${esc(d.detail)}</small>${controls}</div>`;
  }).join("");
  const orders = S.orders.slice().reverse();
  const list = orders.length
    ? orders.map((o) => `<div class="row"><div class="grow"><b>${o.quantity} × ${esc(o.drinkName)}</b><span class="muted">${admin ? esc(o.guestName) + " · " : ""}${time(o.createdAt)}</span></div>
        ${admin && o.status !== "served" && o.status !== "cancelled"
          ? `<div class="inline">${o.status === "new" ? `<button class="btn small" data-act="status" data-id="${o.id}" data-s="preparing">Préparer</button>` : ""}<button class="btn small ok" data-act="status" data-id="${o.id}" data-s="served">Servie</button><button class="icon-btn" data-act="status" data-id="${o.id}" data-s="cancelled" aria-label="Annuler">✕</button></div>`
          : `<span class="chip ${o.status}">${STATUS[o.status] || o.status}</span>`}</div>`).join("")
    : `<div class="empty">${admin ? "Aucune commande pour l'instant." : "Tu n'as encore rien commandé."}</div>`;
  const addDrink = admin ? `<form class="card drink-add-form" data-form="adddrink">
    <h3>Ajouter une boisson</h3>
    <div class="field"><label for="drink-name">Nom</label><input id="drink-name" name="name" maxlength="40" placeholder="Ex. Thé glacé" required value="${esc(draft.drinkName || "")}" data-draft="drinkName"></div>
    <div class="field"><label for="drink-detail">Description</label><input id="drink-detail" name="detail" maxlength="80" placeholder="Ex. Pêche et citron" value="${esc(draft.drinkDetail || "")}" data-draft="drinkDetail"></div>
    <div class="field"><label for="drink-emoji">Emoji</label><input id="drink-emoji" name="emoji" maxlength="8" placeholder="🍹" value="${esc(draft.drinkEmoji || "")}" data-draft="drinkEmoji"></div>
    <button class="btn primary block" type="submit">Ajouter au bar</button>
  </form>` : "";
  return `<h2>Le bar</h2><div class="drinks">${drinks}</div>${addDrink}
    <div class="section-title"><h2>${admin ? "Commandes" : "Mes commandes"}</h2></div><div class="card flat">${list}</div>`;
}

/* Activités */
function activitiesView() {
  const total = S.activities.reduce((n, a) => n + a.votes, 0) || 1;
  const sorted = S.activities.slice().sort((a, b) => b.votes - a.votes);
  const list = sorted.length ? sorted.map((a) => `<div class="card flat vote ${a.voted ? "mine" : ""}"><div class="fill" style="width:${Math.round((a.votes / total) * 100)}%"></div>
      <div class="row"><div class="grow"><b>${esc(a.title)}</b>${a.isNext ? '<span class="chip ok">Prochaine activité</span>' : ""}</div>
      <span class="count">${a.votes}</span>
      <button class="btn small ${a.voted ? "" : "primary"}" data-act="vote" data-id="${a.id}" ${a.voted ? "disabled" : ""}>${a.voted ? "Voté ✓" : "Voter"}</button></div>
      ${S.isAdmin ? `<div class="row"><button class="btn small" data-act="next" data-id="${a.id}" ${a.isNext ? "disabled" : ""}>Choisir comme prochaine</button><button class="btn small ghost danger" data-act="delact" data-id="${a.id}">Supprimer</button></div>` : ""}</div>`).join("")
    : `<div class="card"><div class="empty">${S.isAdmin ? "Ajoute une première activité ci-dessous." : "Aucune activité proposée pour le moment."}</div></div>`;
  const add = S.isAdmin ? `<form class="card" data-form="addact"><div class="field"><label for="act-t">Nouvelle activité</label><div class="inline"><input id="act-t" name="title" maxlength="80" placeholder="Ex. Karaoké" required><button class="btn primary" type="submit">Ajouter</button></div></div></form>` : "";
  return `<h2>Quelle activité ensuite ?</h2><p class="muted">Un seul vote par personne, tu peux le changer à tout moment.</p>${list}${add}`;
}

/* Jeu */
function guestOptions(selected, exceptId) {
  return `<option value="">Choisis un invité…</option>` + S.guests.filter((g) => g.id !== exceptId)
    .map((g) => `<option value="${esc(g.id)}" ${g.id === selected ? "selected" : ""}>${esc(g.name)}</option>`).join("");
}
function revealed(r, isHistory) {
  const guesses = r.guesses || [];
  return `<div class="card"><div class="muted">${isHistory ? "Manche précédente" : "Résultat"}</div>
    <div class="big-q">C'était : ${esc(r.answerName)} 🎯</div><div class="quote">${esc(r.reason)}</div>
    ${guesses.length ? guesses.map((g) => `<div class="guess ${g.answerGuestId === r.answerGuestId ? "right" : ""}"><b>${esc(g.guestName)}</b><div class="muted">${esc(nameOf(g.answerGuestId))}${g.reason ? " · " + esc(g.reason) : ""}</div></div>`).join("") : '<p class="muted">Personne n\'a répondu.</p>'}</div>`;
}
const nameOf = (id) => S.guests.find((g) => g.id === id)?.name || "?";
function gameView() {
  const r = S.game.currentRound, admin = S.isAdmin, history = S.game.history.filter((h) => !r || h.id !== r.id).slice().reverse();
  let main = "";
  if (admin) {
    if (!r || r.revealed) {
      main = (r ? revealed(r) : "") + `<form class="card" data-form="start"><h3>Lancer une manche</h3>
        <div class="field"><label for="g-who">Qui est la bonne réponse ?</label><select id="g-who" name="who" required data-draft="startWho">${guestOptions(draft.startWho)}</select></div>
        <div class="field"><label for="g-why">Association / indice</label><input id="g-why" name="reason" maxlength="240" required placeholder="Ex. Cette chanson lui rappelle l'été 2019" value="${esc(draft.startReason || "")}" data-draft="startReason"></div>
        <button class="btn primary block" type="submit">Lancer la manche</button></form>`;
    } else {
      main = `<div class="card"><div class="muted">Manche en cours · ${r.guessCount} réponse${r.guessCount > 1 ? "s" : ""}</div>
        <div class="big-q">${esc(r.answerName)}</div><div class="quote">${esc(r.reason)}</div>
        ${r.guesses.map((g) => `<div><b>${esc(g.guestName)}</b> <span class="muted">→ ${esc(nameOf(g.answerGuestId))}${g.reason ? " · " + esc(g.reason) : ""}</span></div>`).join("")}
        <button class="btn primary block" data-act="reveal">Révéler la réponse</button></div>`;
    }
  } else if (!r) {
    main = `<div class="card"><div class="empty">🎵 La prochaine manche arrive bientôt.</div></div>`;
  } else if (r.revealed) {
    main = revealed(r);
  } else {
    const mine = r.myGuess;
    const sel = draft.guessWho ?? mine?.answerGuestId ?? "";
    main = `<form class="card" data-form="guess"><h3>Manche en cours</h3><p class="muted">Qui est associé à ce morceau ? ${r.guessCount} réponse${r.guessCount > 1 ? "s" : ""} déjà.</p>
      <div class="field"><label for="g-pick">Ton choix</label><select id="g-pick" name="who" required data-draft="guessWho">${guestOptions(sel, S.currentGuestId)}</select></div>
      <div class="field"><label for="g-r">Pourquoi ? (facultatif)</label><input id="g-r" name="reason" maxlength="240" value="${esc(draft.guessReason ?? mine?.reason ?? "")}" data-draft="guessReason"></div>
      <button class="btn primary block" type="submit">${mine ? "Modifier ma réponse" : "Valider"}</button>
      ${mine ? `<p class="muted">Réponse enregistrée : ${esc(nameOf(mine.answerGuestId))}</p>` : ""}</form>`;
  }
  return `<h2>Chanson mystère</h2>${main}${history.length ? `<div class="section-title"><h3>Manches passées</h3></div>${history.map((h) => revealed(h, true)).join("")}` : ""}`;
}

/* Arrivées */
function arrivalsView() {
  const arrived = S.guests.filter((g) => g.arrivalOrder).sort((a, b) => a.arrivalOrder - b.arrivalOrder);
  const waiting = S.guests.filter((g) => !g.arrivalOrder);
  const admin = S.isAdmin;
  const row = (g, i) => `<div class="row ${g.id === S.currentGuestId ? "me" : ""}"><span class="rank ${g.arrivalOrder ? "" : "pending"}">${g.arrivalOrder || "·"}</span>
    <div class="grow"><b>${esc(g.name)}</b></div>${g.id === S.currentGuestId ? '<span class="chip me">Toi</span>' : ""}
    ${admin ? (g.arrivalOrder
      ? `<button class="icon-btn" data-act="arr" data-id="${g.id}" data-d="up" aria-label="Monter" ${i === 0 ? "disabled" : ""}>↑</button><button class="icon-btn" data-act="arr" data-id="${g.id}" data-d="down" aria-label="Descendre" ${i === arrived.length - 1 ? "disabled" : ""}>↓</button>`
      : `<button class="btn small primary" data-act="arr" data-id="${g.id}" data-d="add">Arrivé</button>`) : ""}</div>`;
  return `<h2>Les arrivées</h2>
    <div class="card flat">${arrived.length ? arrived.map(row).join("") : '<div class="empty">Personne n\'est encore arrivé.</div>'}</div>
    ${waiting.length ? `<div class="section-title"><h3>Pas encore là</h3><span class="muted">${waiting.length}</span></div><div class="card flat">${waiting.map(row).join("")}</div>` : ""}`;
}

/* Comptes (admin) */
function accountsView() {
  const list = S.accounts.length ? S.accounts.map((a) => `<div class="row"><div class="grow"><b>${esc(a.name)}</b><span class="muted">${a.legacy ? "Ancien compte sans code · " : ""}${a.verified ? "Vérifié" : "Non vérifié"}</span></div>
      <button class="btn small ${a.verified ? "" : "ok"}" data-act="verify" data-id="${a.id}" data-v="${!a.verified}">${a.verified ? "Retirer" : "Vérifier"}</button>
      <button class="icon-btn" data-act="delacc" data-id="${a.id}" data-name="${esc(a.name)}" aria-label="Supprimer ${esc(a.name)}">🗑</button></div>`).join("")
    : '<div class="empty">Aucun compte.</div>';
  return `<h2>Comptes</h2><p class="muted">Vérifie les personnes que tu reconnais, supprime les autres.</p><div class="card flat">${list}</div>`;
}

const time = (iso) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

/* ---------- Événements ---------- */
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  const id = b.dataset.id, a = b.dataset.act;
  if (a === "tab") { tab = id; store.set("tab", id); render(); window.scrollTo(0, 0); }
  else if (a === "mode") { authMode = id; authError = ""; render(); }
  else if (a === "logout") { act("/api/logout", {}).finally(() => { token = ""; store.set("token", ""); S = { identity: null }; lastJson = ""; render(); }); }
  else if (a === "qty") { qty[id] = Math.min(10, Math.max(1, (qty[id] || 1) + Number(b.dataset.d))); render(); }
  else if (a === "order") { const n = qty[id] || 1; qty[id] = 1; act("/api/order", { drinkId: id, quantity: n }, "Commande envoyée 🍹"); }
  else if (a === "stock") act("/api/drink-stock", { drinkId: id, available: b.dataset.on === "true" });
  else if (a === "status") act("/api/order-status", { orderId: id, status: b.dataset.s });
  else if (a === "vote") act("/api/activity/vote", { activityId: id }, "Vote enregistré");
  else if (a === "next") act("/api/activity/next", { activityId: id }, "Prochaine activité choisie");
  else if (a === "delact") { if (confirm("Supprimer cette activité ?")) act("/api/activity/delete", { activityId: id }); }
  else if (a === "reveal") act("/api/game/reveal", {}, "Réponse révélée");
  else if (a === "arr") act("/api/account/arrival-order", { accountId: id, direction: b.dataset.d });
  else if (a === "verify") act("/api/account/verify", { accountId: id, verified: b.dataset.v === "true" });
  else if (a === "delacc") { if (confirm(`Supprimer le compte de ${b.dataset.name} ?`)) act("/api/account/delete", { accountId: id }, "Compte supprimé"); }
});

document.addEventListener("input", (e) => { const k = e.target.dataset?.draft; if (k) draft[k] = e.target.value; });

document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, kind = f.dataset.form, v = Object.fromEntries(new FormData(f));
  if (kind === "auth") {
    authError = "";
    try {
      const r = await api(authMode === "login" ? "/api/login" : "/api/register", { name: v.name.trim(), pin: v.pin });
      token = r.token; store.set("token", token); delete draft.name; await refresh(true);
    } catch (err) { authError = err.message; render(); }
  }     else if (kind === "adddrink") {
    try {
      await api("/api/drink-add", { name: v.name, detail: v.detail || "", emoji: v.emoji || "" });
      delete draft.drinkName; delete draft.drinkDetail; delete draft.drinkEmoji;
      toast("Boisson ajoutée au bar");
      await refresh(true);
    } catch (err) { toast(err.message, true); }
  }
  else if (kind === "addact") { f.reset(); act("/api/activity/add", { title: v.title }, "Activité ajoutée"); }
  else if (kind === "start") { draft.startWho = draft.startReason = ""; act("/api/game/start", { answerGuestId: v.who, reason: v.reason }, "Manche lancée 🎵"); }
  else if (kind === "guess") { delete draft.guessWho; delete draft.guessReason; act("/api/game/guess", { answerGuestId: v.who, reason: v.reason || "" }, "Réponse enregistrée"); }
});

refresh(true);
setInterval(() => { if (!document.hidden && S?.identity) refresh(); }, 4000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
