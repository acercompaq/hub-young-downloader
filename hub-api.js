// Talks to the HUB Scuola account APIs: logging in and listing books.
//
// Nothing here writes credentials or tokens to disk or to the console.
// Error messages only ever include HTTP status codes and field names.

import fetch from "node-fetch";

const BCE = "https://bce.mondadorieducation.it/app/mondadorieducation";
// Step 1: Mondadori Education account login with email and password
// (request shape taken from the browser).
const ACCOUNT_LOGIN_URL = `${BCE}/login/hubLoginJsonp`;
// The list of books ("prodotti") activated on the account.
const LIBRARY_URL = `${BCE}/prodotto/listJsonp`;
// Step 2 (NOT VERIFIED YET): turns the account session into the token that
// ms-api.hubscuola.it wants in the "Token-Session" header.
const HUB_LOGIN_URL = "https://ms-api.hubscuola.it/user/internalLogin";

const APP_NAMES = { young: "HUB Young", kids: "HUB Kids" };

/**
 * Logs in with email and password.
 * @returns {Promise<{token: string, sessionId: string}>} token is the HUB
 *   "Token-Session", sessionId is the account session used for the book list.
 */
export async function login(email, password, platform) {
    // The site wraps the real JSON body inside another JSON object, so do the same.
    const inner = {
        idSito: "ED",
        username: email,
        password,
        rememberMe: false,
        domain: "hubscuola",
        gRecaptchaResponse: "",
        verifyRecaptcha: false,
        addFullProfile: true,
        addHubEncryptedUser: true,
        refreshLocalData: true,
        activatePromos: true,
    };
    const accountRes = await fetch(ACCOUNT_LOGIN_URL, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/plain, */*",
            Origin: "https://www.hubscuola.it",
            Referer: "https://www.hubscuola.it/",
        },
        body: JSON.stringify({
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(inner),
        }),
    });
    const account = await readJson(accountRes, "account login");
    if (account.result && String(account.result).toUpperCase() !== "OK") {
        throw new Error("Login failed: wrong email or password" + (account.message ? ` (${account.message})` : ""));
    }
    const data = account.data || account;
    const sessionId = data.sessionId || data.session?.id;
    if (!sessionId) {
        throw new Error(`Login failed: no session id in the account login response (fields: ${fieldList(account)}; data: ${fieldList(data)})`);
    }

    // The HUB token may already be in the login response.
    let token = findToken(data, ["tokenSession", "hubToken", "tokenId"]);
    if (!token) token = await hubLogin(data, sessionId, email, platform);
    return { token, sessionId };
}

// NOT VERIFIED: best guess at how the site gets the Token-Session.
async function hubLogin(data, sessionId, email, platform) {
    const hubRes = await fetch(HUB_LOGIN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            app: { name: APP_NAMES[platform], type: platform, version: "7.6" },
            browser: { name: "Chrome", version: "120" },
            os: { name: "Windows", version: "10" },
            platform: "web",
            tokenId: sessionId,
            username: data.username || email,
        }),
    });
    const hub = await readJson(hubRes, "HUB login");
    const token = findToken(hub, ["tokenId", "token", "tokenSession", "sessionToken"]);
    if (!token) {
        throw new Error(`Login failed: no token in the HUB login response (fields: ${fieldList(hub)})`);
    }
    return token;
}

/**
 * Lists the books activated on the account.
 * @param {string} sessionId the account session id returned by login()
 * @returns {Promise<{id: string, title: string}[]>}
 */
export async function listBooks(sessionId) {
    const books = [];
    const seen = new Set();
    for (let page = 1; page <= 50; page++) {
        const params = new URLSearchParams({
            idSito: "ED",
            sessionId,
            page: String(page),
            action: "hubscuola",
            type: "INT",
            excludedClassiAnagrafiche: "RE-93,90-93",
            publisher: "",
            search: "",
            sort: "date_desc",
            tab: "attivati",
            favorite: "false",
            callback: "callback",
        });
        const res = await fetch(`${LIBRARY_URL}?${params}`, {
            headers: { Referer: "https://www.hubscuola.it/", Cookie: `sessionId=${sessionId}` },
        });
        if (res.status === 401) throw new Error("Session expired, log in again");
        const body = await readJson(res, "book list");
        if (body.result && String(body.result).toUpperCase() !== "OK") {
            throw new Error("Could not load the book list" + (body.message ? ` (${body.message})` : ""));
        }
        const items = findBookArray(body);
        if (!items) throw new Error(`Could not find the book list in the response (fields: ${fieldList(body)})`);
        let added = 0;
        for (const item of items) {
            const id = item.idVolume ?? item.volumeId ?? item.hubId ?? item.id;
            if (id == null || seen.has(String(id))) continue;
            seen.add(String(id));
            added++;
            books.push({ id: String(id), title: String(item.title ?? item.titolo ?? item.name ?? item.nome ?? `Book ${id}`) });
        }
        if (added === 0) break;
    }
    return books;
}

async function readJson(res, what) {
    if (!res.ok) throw new Error(`${what} failed (HTTP ${res.status})`);
    const text = await res.text();
    try {
        return JSON.parse(text);
    } catch {
        // JSONP: callback({...})
        const m = text.match(/^[\w$.]*\(([\s\S]*)\)\s*;?\s*$/);
        if (m) return JSON.parse(m[1]);
        throw new Error(`${what} did not return JSON`);
    }
}

// The token can be at the top level or under "data"/"user".
function findToken(obj, keys) {
    for (const node of [obj, obj?.data, obj?.user, obj?.data?.user]) {
        if (!node || typeof node !== "object") continue;
        for (const key of keys) {
            if (typeof node[key] === "string" && node[key]) return node[key];
        }
    }
    return null;
}

// The library can be a bare array, or wrapped in an object.
function findBookArray(body) {
    if (Array.isArray(body)) return body;
    for (const key of ["books", "library", "data", "items", "prodotti", "products", "list", "results", "publications", "volumes"]) {
        if (Array.isArray(body?.[key])) return body[key];
        if (body?.[key] && typeof body[key] === "object") {
            const inner = findBookArray(body[key]);
            if (inner) return inner;
        }
    }
    return null;
}

// Field names only, never values, so nothing secret ends up in an error.
function fieldList(obj) {
    if (!obj || typeof obj !== "object") return typeof obj;
    return Object.keys(obj).join(", ") || "none";
}

/**
 * Parses a selection like "1,3-5", "all" into 0-based indexes.
 * Returns null if the input is not valid.
 */
export function parseSelection(input, count) {
    const text = String(input).trim().toLowerCase();
    if (text === "all" || text === "*") return [...Array(count).keys()];
    const picked = new Set();
    for (const part of text.split(/[\s,]+/).filter(Boolean)) {
        const m = part.match(/^(\d+)(?:-(\d+))?$/);
        if (!m) return null;
        const from = Number(m[1]);
        const to = m[2] ? Number(m[2]) : from;
        if (from < 1 || to > count || from > to) return null;
        for (let i = from; i <= to; i++) picked.add(i - 1);
    }
    return picked.size ? [...picked].sort((a, b) => a - b) : null;
}
