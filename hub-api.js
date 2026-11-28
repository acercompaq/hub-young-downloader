// Talks to the HUB Scuola account APIs: logging in and listing books.
//
// Nothing here writes credentials or tokens to disk or to the console.
// Error messages only ever include HTTP status codes and field names.

import fetch from "node-fetch";

// Step 1: the Mondadori Education account login, which checks the email and
// password and returns a session id.
const ACCOUNT_LOGIN_URL = "https://bce.mondadorieducation.it/app/mondadorieducation/login/loginJsonp";
// Step 2: HUB's own login, which turns that session id into the token
// ("Token-Session") that the rest of the API wants.
const HUB_LOGIN_URL = "https://ms-api.hubscuola.it/user/internalLogin";
// The list of books on the account.
const LIBRARY_URL = platform => `https://ms-api.hubscuola.it/getLibrary/${platform}?version=7.6&platform=web&app=v2`;

const APP_NAMES = { young: "HUB Young", kids: "HUB Kids" };

/**
 * Logs in with email and password and returns the HUB session token.
 * @param {string} email
 * @param {string} password
 * @param {"young"|"kids"} platform
 */
export async function login(email, password, platform) {
    // Step 1: account login.
    const params = new URLSearchParams({ username: email, password });
    const accountRes = await fetch(ACCOUNT_LOGIN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params.toString(),
    });
    const account = await readJson(accountRes, "account login");
    if (account.result && String(account.result).toUpperCase() !== "OK") {
        throw new Error("Login failed: wrong email or password" + (account.message ? ` (${account.message})` : ""));
    }
    const data = account.data || account;
    const sessionId = data.sessionId || data.tokenId || data.token;
    if (!sessionId) {
        throw new Error(`Login failed: no session id in the account login response (fields: ${fieldList(account)})`);
    }

    // Step 2: HUB login.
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
    const token = findToken(hub);
    if (!token) {
        throw new Error(`Login failed: no token in the HUB login response (fields: ${fieldList(hub)})`);
    }
    return token;
}

/**
 * Lists the books on the account.
 * @returns {Promise<{id: string, title: string}[]>}
 */
export async function listBooks(token, platform) {
    const res = await fetch(LIBRARY_URL(platform), {
        headers: { "Token-Session": token, "Content-Type": "application/json" },
    });
    if (res.status === 401) throw new Error("Token not valid or expired, log in again");
    const body = await readJson(res, "book list");
    const items = findBookArray(body);
    if (!items) throw new Error(`Could not find the book list in the response (fields: ${fieldList(body)})`);

    const books = [];
    const seen = new Set();
    for (const item of items) {
        const id = item.id ?? item.volumeId ?? item.publicationId ?? item.idVolume;
        if (id == null || seen.has(String(id))) continue;
        seen.add(String(id));
        books.push({ id: String(id), title: String(item.title ?? item.name ?? item.titolo ?? `Book ${id}`) });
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
function findToken(obj) {
    for (const node of [obj, obj?.data, obj?.user, obj?.data?.user]) {
        if (!node || typeof node !== "object") continue;
        for (const key of ["tokenId", "token", "tokenSession", "sessionToken"]) {
            if (typeof node[key] === "string" && node[key]) return node[key];
        }
    }
    return null;
}

// The library can be a bare array, or wrapped in an object.
function findBookArray(body) {
    if (Array.isArray(body)) return body;
    for (const key of ["books", "library", "data", "items", "publications", "volumes"]) {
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
