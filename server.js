const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const PORT = Number(process.env.PORT || 3000);
// Mot de passe ADMIN initial (changeable ensuite depuis le menu du compte).
// Pour le réinitialiser en cas d'oubli : démarrer une fois avec RESET_ADMIN_PASSWORD="1234".
const DEFAULT_ADMIN_PASSWORD = process.env.ADMIN_PIN || process.env.HOST_PIN || "2468";
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "data.json");
const PUBLIC_DIR = path.join(__dirname, "public");
const sessions = new Map();
const loginFailures = new Map();
const drinks = [
  { id: "eau", name: "Eau pétillante", detail: "Fraîche et désaltérante", emoji: "🫧" },
  { id: "limonade", name: "Limonade", detail: "Le petit goût de fête", emoji: "🍋" },
  { id: "cola", name: "Cola", detail: "Avec ou sans glaçons", emoji: "🥤" },
  { id: "jus", name: "Jus de fruits", detail: "Orange, pomme ou multifruits", emoji: "🍊" },
  { id: "mocktail", name: "Mocktail du jour", detail: "Surprise sans alcool", emoji: "🍹" },
  { id: "cocktail", name: "Cocktail du jour", detail: "Demande au barman", emoji: "🍸" }
];

const RESET_ADMIN_PASSWORD = process.env.RESET_ADMIN_PASSWORD || "";
if (!/^\d{4}$/.test(DEFAULT_ADMIN_PASSWORD)) throw new Error("ADMIN_PIN doit contenir exactement 4 chiffres.");
if (RESET_ADMIN_PASSWORD && !/^\d{4}$/.test(RESET_ADMIN_PASSWORD)) throw new Error("RESET_ADMIN_PASSWORD doit contenir exactement 4 chiffres.");

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function createInitialState() {
  return {
    accounts: [],
    arrivalOrder: [],
    drinkAvailability: Object.fromEntries(drinks.map((drink) => [drink.id, true])),
    orders: [],
    game: { currentRound: null, history: [] },
    activities: [],
    nextActivityId: null,
    admin: null
  };
}

function loadState() {
  try {
    const stored = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    const { guests: legacyGuests, ...saved } = stored;
    const accounts = saved.accounts || legacyGuests || [];
    accounts.forEach((account) => {
      if (!account.publicId) account.publicId = crypto.randomUUID();
      account.createdAt = account.createdAt || account.joinedAt || new Date().toISOString();
      account.verified = Boolean(account.verified);
      account.legacy = !account.pinSalt || !account.pinHash;
    });
    const accountIds = new Set(accounts.map((account) => account.id));
    return {
      ...createInitialState(),
      ...saved,
      accounts,
      arrivalOrder: (saved.arrivalOrder || []).filter((id) => accountIds.has(id)),
      drinkAvailability: Object.fromEntries(drinks.map((drink) => [
        drink.id,
        typeof saved.drinkAvailability?.[drink.id] === "boolean" ? saved.drinkAvailability[drink.id] : true
      ])),
      orders: Array.isArray(saved.orders) ? saved.orders : [],
      game: saved.game || { currentRound: null, history: [] },
      activities: Array.isArray(saved.activities)
        ? saved.activities.map((activity) => ({ ...activity, votes: activity.votes || {} }))
        : [],
      nextActivityId: saved.nextActivityId || null,
      admin: saved.admin?.pinHash && saved.admin?.pinSalt ? saved.admin : null
    };
  } catch (error) {
    if (error.code === "ENOENT") return createInitialState();
    throw error;
  }
}

let state = loadState();

function makeSecret(secret) {
  const salt = crypto.randomBytes(16).toString("hex");
  return { pinSalt: salt, pinHash: hashPin(secret, salt) };
}

function verifySecret(secret, record) {
  if (typeof secret !== "string" || !record?.pinSalt || !record?.pinHash) return false;
  return crypto.timingSafeEqual(Buffer.from(hashPin(secret, record.pinSalt), "hex"), Buffer.from(record.pinHash, "hex"));
}

if (!state.admin || RESET_ADMIN_PASSWORD) {
  state.admin = makeSecret(RESET_ADMIN_PASSWORD || DEFAULT_ADMIN_PASSWORD);
  saveState();
}

function saveState() {
  const temporaryFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(temporaryFile, JSON.stringify(state, null, 2));
  fs.renameSync(temporaryFile, DATA_FILE);
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 32_768) throw new HttpError(413, "Requête trop volumineuse.");
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Requête JSON invalide.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "Le corps de la requête doit être un objet JSON.");
  }
  return body;
}

function requestSession(request) {
  const token = request.headers["x-session-token"];
  return token ? sessions.get(token) : null;
}

function requireAdmin(request) {
  const session = requestSession(request);
  if (!session?.isAdmin) throw new HttpError(401, "Connexion ADMIN requise.");
}

function requireAccount(request) {
  const session = requestSession(request);
  if (!session || session.isAdmin) throw new HttpError(401, "Connecte-toi avec ton compte invité.");
  const account = state.accounts.find((entry) => entry.id === session.accountId);
  if (!account) throw new HttpError(401, "Compte introuvable. Reconnecte-toi.");
  return account;
}

function createSession(details) {
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, details);
  return token;
}

function hashPin(pin, salt) {
  return crypto.scryptSync(pin, salt, 64).toString("hex");
}

function accountByName(name) {
  const normalizedName = name.trim().toLocaleLowerCase("fr-FR");
  return state.accounts.find((account) => account.name.toLocaleLowerCase("fr-FR") === normalizedName);
}

function checkLoginLimit(request) {
  const address = request.socket.remoteAddress || "unknown";
  const attempt = loginFailures.get(address);
  if (attempt?.blockedUntil > Date.now()) throw new HttpError(429, "Trop de tentatives. Réessaie dans une minute.");
  if (attempt?.blockedUntil) loginFailures.delete(address);
  return address;
}

function failLogin(address) {
  const attempt = loginFailures.get(address) || { failures: 0 };
  attempt.failures += 1;
  if (attempt.failures >= 5) {
    attempt.failures = 0;
    attempt.blockedUntil = Date.now() + 60_000;
  }
  loginFailures.set(address, attempt);
}

function validPin(pin) {
  return typeof pin === "string" && /^\d{4}$/.test(pin);
}

function arrivalPosition(accountId) {
  const index = state.arrivalOrder.indexOf(accountId);
  return index < 0 ? null : index + 1;
}

function publicState(request) {
  const session = requestSession(request);
  const isAdmin = Boolean(session?.isAdmin);
  const account = !isAdmin && session
    ? state.accounts.find((entry) => entry.id === session.accountId)
    : null;
  const voterId = isAdmin ? "admin" : account?.id;
  const round = state.game.currentRound;
  const revealRound = (entry) => ({
    id: entry.id,
    answerGuestId: entry.answerGuestId,
    answerName: entry.answerName,
    reason: entry.reason,
    startedAt: entry.startedAt,
    revealed: entry.revealed,
    guessCount: Object.keys(entry.guesses).length,
    guesses: Object.entries(entry.guesses).map(([accountId, guess]) => ({
      ...guess,
      guestId: state.accounts.find((guest) => guest.id === accountId)?.publicId
    }))
  });
  let visibleRound = null;
  if (round) {
    visibleRound = isAdmin || round.revealed
      ? revealRound(round)
      : {
        id: round.id,
        startedAt: round.startedAt,
        revealed: false,
        guessCount: Object.keys(round.guesses).length,
        guesses: [],
        myGuess: account ? round.guesses[account.id] || null : null
      };
  }

  return {
    drinks: drinks.map((drink) => ({
      ...drink,
      available: state.drinkAvailability[drink.id] !== false
    })),
    guests: state.accounts.map((entry) => ({
      id: entry.publicId,
      name: entry.name,
      arrivalOrder: arrivalPosition(entry.id)
    })),
    currentGuestId: account?.publicId || null,
    identity: session ? { name: isAdmin ? "ADMIN" : account?.name, isAdmin } : null,
    orders: (isAdmin ? state.orders : state.orders.filter((order) => order.guestId === account?.id))
      .map(({ guestId, ...order }) => order),
    game: { currentRound: visibleRound, history: state.game.history.slice(-3).map(revealRound) },
    activities: state.activities.map((activity) => ({
      id: activity.id,
      title: activity.title,
      votes: Object.keys(activity.votes || {}).length,
      voted: Boolean(voterId && activity.votes?.[voterId]),
      isNext: activity.id === state.nextActivityId
    })),
    accounts: isAdmin ? state.accounts.map((entry) => ({
      id: entry.publicId,
      name: entry.name,
      createdAt: entry.createdAt,
      verified: entry.verified,
      legacy: entry.legacy,
      arrivalOrder: arrivalPosition(entry.id)
    })) : [],
    isAdmin
  };
}

const staticFiles = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]]
]);

async function handleRequest(request, response) {
  const url = new URL(request.url, "http://localhost");

  if (request.method === "GET" && staticFiles.has(url.pathname)) {
    const [file, contentType] = staticFiles.get(url.pathname);
    response.writeHead(200, { "Content-Type": contentType, "Cache-Control": "no-cache" });
    response.end(fs.readFileSync(path.join(PUBLIC_DIR, file)));
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/state") {
    sendJson(response, 200, publicState(request));
    return;
  }

  if (request.method !== "POST") throw new HttpError(404, "Page introuvable.");
  const body = await readJson(request);

  if (url.pathname === "/api/register") {
    if (typeof body.name !== "string" || body.name.trim().length < 1 || body.name.trim().length > 40) {
      throw new HttpError(400, "Le nom doit contenir entre 1 et 40 caractères.");
    }
    if (body.name.trim().toLocaleLowerCase("fr-FR") === "admin") {
      throw new HttpError(400, "Le nom ADMIN est réservé.");
    }
    if (!validPin(body.pin)) throw new HttpError(400, "Le PIN doit contenir exactement 4 chiffres.");
    if (accountByName(body.name)) throw new HttpError(409, "Ce nom existe déjà. Connecte-toi ou choisis un autre nom.");

    const salt = crypto.randomBytes(16).toString("hex");
    const account = {
      id: crypto.randomUUID(),
      publicId: crypto.randomUUID(),
      name: body.name.trim(),
      pinSalt: salt,
      pinHash: hashPin(body.pin, salt),
      createdAt: new Date().toISOString(),
      verified: false,
      legacy: false
    };
    state.accounts.push(account);
    saveState();
    sendJson(response, 201, { token: createSession({ accountId: account.id, isAdmin: false }) });
    return;
  }

  if (url.pathname === "/api/login") {
    const address = checkLoginLimit(request);
    if (typeof body.name !== "string" || body.name.trim().length < 1 || typeof body.pin !== "string" || body.pin.length < 1 || body.pin.length > 8) {
      failLogin(address);
      throw new HttpError(400, "Entre ton nom et ton PIN à 4 chiffres.");
    }

    if (body.name.trim().toLocaleLowerCase("fr-FR") === "admin") {
      if (!verifySecret(body.pin, state.admin)) {
        failLogin(address);
        throw new HttpError(401, "Nom ou PIN incorrect.");
      }
      loginFailures.delete(address);
      sendJson(response, 200, { token: createSession({ isAdmin: true }) });
      return;
    }

    if (!validPin(body.pin)) {
      failLogin(address);
      throw new HttpError(400, "Entre ton nom et ton PIN à 4 chiffres.");
    }
    const account = accountByName(body.name);
    const valid = account?.pinSalt && account?.pinHash && verifySecret(body.pin, account);
    if (!valid) {
      failLogin(address);
      throw new HttpError(401, "Nom ou PIN incorrect.");
    }
    loginFailures.delete(address);
    sendJson(response, 200, { token: createSession({ accountId: account.id, isAdmin: false }) });
    return;
  }

  if (url.pathname === "/api/account/password") {
    const session = requestSession(request);
    if (!session) throw new HttpError(401, "Connecte-toi pour changer ton code.");
    const address = checkLoginLimit(request);
    const current = typeof body.current === "string" ? body.current : "";
    const next = typeof body.next === "string" ? body.next : "";
    const token = request.headers["x-session-token"];
    if (session.isAdmin) {
      if (!verifySecret(current, state.admin)) {
        failLogin(address);
        throw new HttpError(401, "Code actuel incorrect.");
      }
      if (!validPin(next)) throw new HttpError(400, "Le nouveau code doit contenir exactement 4 chiffres.");
      if (next === current) throw new HttpError(400, "Choisis un code différent de l'actuel.");
      state.admin = makeSecret(next);
      for (const [other, details] of sessions) if (details.isAdmin && other !== token) sessions.delete(other);
    } else {
      const account = requireAccount(request);
      if (!verifySecret(current, account)) {
        failLogin(address);
        throw new HttpError(401, "PIN actuel incorrect.");
      }
      if (!validPin(next)) throw new HttpError(400, "Le nouveau PIN doit contenir exactement 4 chiffres.");
      if (next === current) throw new HttpError(400, "Choisis un PIN différent de l'actuel.");
      Object.assign(account, makeSecret(next));
      account.legacy = false;
      for (const [other, details] of sessions) if (details.accountId === account.id && other !== token) sessions.delete(other);
    }
    loginFailures.delete(address);
    saveState();
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/logout") {
    const token = request.headers["x-session-token"];
    if (token) sessions.delete(token);
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/order") {
    const account = requireAccount(request);
    const drink = drinks.find((entry) => entry.id === body.drinkId);
    const quantity = Number(body.quantity);
    if (!drink) throw new HttpError(400, "Boisson indisponible.");
    if (state.drinkAvailability[drink.id] === false) throw new HttpError(409, "Cette boisson est momentanément en rupture de stock.");
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      throw new HttpError(400, "La quantité doit être comprise entre 1 et 10.");
    }
    state.orders.push({
      id: crypto.randomUUID(),
      guestId: account.id,
      guestName: account.name,
      drinkId: drink.id,
      drinkName: drink.name,
      quantity,
      status: "new",
      createdAt: new Date().toISOString()
    });
    saveState();
    sendJson(response, 201, { ok: true });
    return;
  }

  if (url.pathname === "/api/drink-stock") {
    requireAdmin(request);
    if (!drinks.some((drink) => drink.id === body.drinkId)) throw new HttpError(404, "Boisson introuvable.");
    if (typeof body.available !== "boolean") throw new HttpError(400, "Indique si la boisson est en stock.");
    state.drinkAvailability[body.drinkId] = body.available;
    saveState();
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/order-status") {
    requireAdmin(request);
    const order = state.orders.find((entry) => entry.id === body.orderId);
    if (!order) throw new HttpError(404, "Commande introuvable.");
    if (!["preparing", "served", "cancelled"].includes(body.status)) {
      throw new HttpError(400, "Statut de commande invalide.");
    }
    order.status = body.status;
    saveState();
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/account/verify") {
    requireAdmin(request);
    const account = state.accounts.find((entry) => entry.publicId === body.accountId);
    if (!account) throw new HttpError(404, "Compte introuvable.");
    account.verified = Boolean(body.verified);
    saveState();
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/account/delete") {
    requireAdmin(request);
    const account = state.accounts.find((entry) => entry.publicId === body.accountId);
    if (!account) throw new HttpError(404, "Compte introuvable.");
    state.accounts = state.accounts.filter((entry) => entry.id !== account.id);
    state.arrivalOrder = state.arrivalOrder.filter((id) => id !== account.id);
    state.orders = state.orders.filter((order) => order.guestId !== account.id);
    state.activities.forEach((activity) => { delete activity.votes?.[account.id]; });
    const rounds = [...state.game.history, state.game.currentRound].filter(Boolean);
    rounds.forEach((round) => { delete round.guesses[account.id]; });
    for (const [token, session] of sessions) {
      if (session.accountId === account.id) sessions.delete(token);
    }
    saveState();
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/account/arrival-order") {
    requireAdmin(request);
    const account = state.accounts.find((entry) => entry.publicId === body.accountId);
    if (!account) throw new HttpError(404, "Compte introuvable.");
    const currentIndex = state.arrivalOrder.indexOf(account.id);
    if (body.direction === "add" && currentIndex < 0) {
      state.arrivalOrder.push(account.id);
    } else if (currentIndex >= 0 && ["up", "down"].includes(body.direction)) {
      const targetIndex = currentIndex + (body.direction === "up" ? -1 : 1);
      if (targetIndex >= 0 && targetIndex < state.arrivalOrder.length) {
        const [moved] = state.arrivalOrder.splice(currentIndex, 1);
        state.arrivalOrder.splice(targetIndex, 0, moved);
      }
    } else {
      throw new HttpError(400, "Modification de l'ordre d'arrivée invalide.");
    }
    saveState();
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/game/start") {
    requireAdmin(request);
    if (state.game.currentRound && !state.game.currentRound.revealed) {
      throw new HttpError(409, "Révèle la manche en cours avant d'en lancer une autre.");
    }
    const answerGuest = state.accounts.find((entry) => entry.publicId === body.answerGuestId);
    if (!answerGuest) throw new HttpError(404, "Invité introuvable.");
    if (typeof body.reason !== "string" || !body.reason.trim() || body.reason.trim().length > 240) {
      throw new HttpError(400, "Ajoute une association de 1 à 240 caractères.");
    }
    if (state.game.currentRound) state.game.history.push(state.game.currentRound);
    state.game.currentRound = {
      id: crypto.randomUUID(),
      answerGuestId: answerGuest.publicId,
      answerName: answerGuest.name,
      reason: body.reason.trim(),
      startedAt: new Date().toISOString(),
      revealed: false,
      guesses: {}
    };
    saveState();
    sendJson(response, 201, { ok: true });
    return;
  }

  if (url.pathname === "/api/game/guess") {
    const account = requireAccount(request);
    const round = state.game.currentRound;
    if (!round || round.revealed) throw new HttpError(409, "Aucune manche ouverte pour le moment.");
    if (typeof body.answerGuestId !== "string" || !state.accounts.some((entry) => entry.publicId === body.answerGuestId)) {
      throw new HttpError(400, "Choisis un invité dans la liste.");
    }
    if (typeof body.reason !== "string" || body.reason.trim().length > 240) {
      throw new HttpError(400, "La réponse doit faire au maximum 240 caractères.");
    }
    round.guesses[account.id] = {
      guestName: account.name,
      answerGuestId: body.answerGuestId,
      reason: body.reason.trim(),
      submittedAt: new Date().toISOString()
    };
    saveState();
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/game/reveal") {
    requireAdmin(request);
    if (!state.game.currentRound) throw new HttpError(404, "Aucune manche à révéler.");
    state.game.currentRound.revealed = true;
    saveState();
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/activity/add") {
    requireAdmin(request);
    if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 80) {
      throw new HttpError(400, "Le nom de l'activité doit faire entre 1 et 80 caractères.");
    }
    state.activities.push({
      id: crypto.randomUUID(),
      title: body.title.trim(),
      createdAt: new Date().toISOString(),
      votes: {}
    });
    saveState();
    sendJson(response, 201, { ok: true });
    return;
  }

  if (url.pathname === "/api/activity/vote") {
    const session = requestSession(request);
    if (!session) throw new HttpError(401, "Connecte-toi pour voter.");
    const activity = state.activities.find((entry) => entry.id === body.activityId);
    if (!activity) throw new HttpError(404, "Activité introuvable.");
    const voterId = session.isAdmin ? "admin" : session.accountId;
    state.activities.forEach((entry) => { delete entry.votes[voterId]; });
    activity.votes[voterId] = true;
    saveState();
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/activity/next") {
    requireAdmin(request);
    const activity = state.activities.find((entry) => entry.id === body.activityId);
    if (!activity) throw new HttpError(404, "Activité introuvable.");
    state.nextActivityId = activity.id;
    saveState();
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/activity/delete") {
    requireAdmin(request);
    const activity = state.activities.find((entry) => entry.id === body.activityId);
    if (!activity) throw new HttpError(404, "Activité introuvable.");
    state.activities = state.activities.filter((entry) => entry.id !== activity.id);
    if (state.nextActivityId === activity.id) state.nextActivityId = null;
    saveState();
    sendJson(response, 200, { ok: true });
    return;
  }

  throw new HttpError(404, "Page introuvable.");
}

const server = http.createServer((request, response) => {
  handleRequest(request, response).catch((error) => {
    const status = error instanceof HttpError ? error.status : 500;
    if (status === 500) console.error(error);
    if (!response.headersSent) sendJson(response, status, { error: status === 500 ? "Erreur interne du serveur." : error.message });
    else response.destroy(error);
  });
});

if (require.main === module) {
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Site prêt sur http://localhost:${PORT}`);
    console.log(RESET_ADMIN_PASSWORD
      ? "Mot de passe ADMIN réinitialisé avec RESET_ADMIN_PASSWORD (retire cette variable ensuite)."
      : "Connexion organisateur : nom ADMIN. Change le code dans le menu du compte.");
  });
}

module.exports = { server };
