/* Fetch Helper */
async function handleApi(url, options = {}) {
    let resp = await fetch(url, {credentials: 'include', ...options});

    if (!resp.ok) {
        if (resp.status === 401) {
            console.error(`Error fetching ${url}: User is not authorized.`);
            return null;
        }
        if (resp.status === 403) {
            console.error(`Error fetching ${url}: Insufficient permissions to access this content.`);
            return null;
        }

        console.error(`Error fetching ${url}: ${resp.statusText}`);
        return null;
    }

    return resp;
}


/* Cryptography Helpers */

async function generateIdentity() {
    return await window.crypto.subtle.generateKey(
        {
            name: "RSA-OAEP",
            modulusLength: 2048,
            publicExponent: new Uint8Array([1, 0, 1]), // 65537
            hash: "SHA-256",
        },
        true,
        ["encrypt", "decrypt"]
    );
}

async function deriveKey(password, salt) {
    let enc = new TextEncoder();
    let keyMaterial = await window.crypto.subtle.importKey(
        "raw", enc.encode(password), {name: "PBKDF2"}, false, ["deriveKey"]
    );
    return window.crypto.subtle.deriveKey(
        {name: "PBKDF2", salt: salt, iterations: 100000, hash: "SHA-256"},
        keyMaterial,
        {name: "AES-GCM", length: 256},
        false,
        ["encrypt", "decrypt"]
    );
}

async function hashSHA256(message) {
    let msgBuffer = new TextEncoder().encode(message);
    let hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
    return arrayBufferToHex(hashBuffer);
}

function hexToArrayBuffer(hexString) {
    if (!hexString) return new Uint8Array(0);
    return new Uint8Array(hexString.match(/.{1,2}/g).map(byte => parseInt(byte, 16)));
}

function arrayBufferToHex(buffer) {
    return Array.from(new Uint8Array(buffer))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
}

async function encryptAES(key, dataBuffer) {
    let iv = crypto.getRandomValues(new Uint8Array(12));
    let encrypted = await window.crypto.subtle.encrypt(
        {name: "AES-GCM", iv: iv},
        key,
        dataBuffer
    );

    let combined = new Uint8Array(iv.length + encrypted.byteLength);
    combined.set(iv);
    combined.set(new Uint8Array(encrypted), iv.length);
    return combined.buffer;
}

async function decryptAES(key, combinedBuffer) {
    let iv = combinedBuffer.slice(0, 12);
    let data = combinedBuffer.slice(12);

    return window.crypto.subtle.decrypt(
        {name: "AES-GCM", iv: iv},
        key,
        data
    );
}

function generateRecoveryCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // No I, 1, O, 0 to avoid confusion
    let code = "";
    const randomVals = new Uint32Array(16);
    crypto.getRandomValues(randomVals);

    for (let i = 0; i < 16; i++) {
        if (i > 0 && i % 4 === 0) code += "-";
        code += chars[randomVals[i] % chars.length];
    }
    return code;
}