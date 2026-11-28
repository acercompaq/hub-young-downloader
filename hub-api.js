// Talks to the HUB Scuola account APIs: logging in and listing books.
// The requests copy what the website sends (taken from the browser's
// Network tab).
//
// Nothing here writes credentials or tokens to disk or to the console.
// Error messages only ever include HTTP status codes and field names.

import fetch from "node-fetch";

// Step 1: Mondadori Education account login with email and password.
// Returns the account sessionId and a signed user (hubEncryptedUser).
const ACCOUNT_LOGIN_URL = "https://bce.mondadorieducation.it/app/mondadorieducation/login/hubLoginJsonp";
// Step 2: HUB's own login, which turns those into the "Token-Session" token.
const HUB_LOGIN_URL = "https://ms-api.hubscuola.it/user/internalLogin";
// The books on the account, for HUB Young or HUB Kids.
const LIBRARY_URL = platform => `https://ms-api.hubscuola.it/getLibrary/${platform}?version=${APP_VERSION}&platform=web&app=v2`;

const APP_VERSION = "7.7";
const APP_NAMES = { young: "HUB Young", kids: "HUB Kids" };
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";
const siteHeaders = platform => ({
    Accept: "application/json, text/plain, */*",
    "Content-Type": "application/json",
    Origin: `https://${platform}.hubscuola.it`,
    Referer: `https://${platform}.hubscuola.it/`,
    "User-Agent": USER_AGENT,
});

/**
 * Logs in with email and password and returns the HUB "Token-Session".
 * @param {string} email
 * @param {string} password
 * @param {"young"|"kids"} platform
 */
export async function login(email, password, platform) {
    // Step 1. The site wraps the real JSON body inside another JSON object,
    // so do the same.
    const accountRes = await fetch(ACCOUNT_LOGIN_URL, {
        method: "POST",
        headers: {
            Accept: "application/json, text/plain, */*",
            "Content-Type": "application/json",
            Origin: "https://www.hubscuola.it",
            Referer: "https://www.hubscuola.it/",
            "User-Agent": USER_AGENT,
        },
        body: JSON.stringify({
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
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
            }),
        }),
    });
    const account = await readJson(accountRes, "Account login");
    if (String(account.result).toUpperCase() !== "OK") {
        throw new Error("Login failed: wrong email or password" + (account.message ? ` (${account.message})` : ""));
    }
    const data = account.data || {};
    const sessionId = data.sessionId;
    const jwt = data.hubEncryptedUser;
    const username = data.profile?.username || data.fullProfile?.username || data.fullProfile?.valuesByName?.username;
    if (!sessionId || !jwt || !username) {
        throw new Error(`Login failed: the account login response is missing sessionId, hubEncryptedUser or username (fields: ${fieldList(data)})`);
    }

    // Step 2.
    const hubRes = await fetch(HUB_LOGIN_URL, {
        method: "POST",
        headers: siteHeaders(platform),
        body: JSON.stringify({
            userData: {
                browser: { name: "Chrome", version: "158.0.0.0", major: "158" },
                so: { name: "Windows", version: "10" },
                app: { name: APP_NAMES[platform], type: platform, version: APP_VERSION },
                platform: "web",
                userAgent: USER_AGENT,
            },
            username,
            sessionId,
            jwt,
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
 * Lists the books on the account.
 * @returns {Promise<{id: string, title: string}[]>}
 */
export async function listBooks(token, platform) {
    const res = await fetch(LIBRARY_URL(platform), {
        headers: { ...siteHeaders(platform), "Token-Session": token },
    });
    if (res.status === 401) throw new Error("Token not valid or expired, log in again");
    const body = await readJson(res, "Book list");
    const items = findBookArray(body);
    if (!items) throw new Error(`Could not find the book list in the response (fields: ${fieldList(body)})`);

    const books = [];
    const seen = new Set();
    for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const id = item.id ?? item.volumeId ?? item.idVolume ?? item.publicationId;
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
