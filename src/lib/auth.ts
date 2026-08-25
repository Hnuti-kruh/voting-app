import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "kruh_session";

export type Session = {
    role: "admin" | "voter";
    voterId?: number;
    username: string;
    fullName: string;
    expiresAt: number;
};

type StoredSession = Session & { version: 1 };

function getSessionSecret() {
    const secret = process.env.SESSION_SECRET;

    if (!secret || secret.length < 32) {
        throw new Error("SESSION_SECRET musí obsahovat alespoň 32 znaků.");
    }

    return secret;
}

function encode(value: string) {
    return Buffer.from(value).toString("base64url");
}

function decode(value: string) {
    return Buffer.from(value, "base64url").toString("utf8");
}

function sign(value: string) {
    return createHmac("sha256", getSessionSecret()).update(value).digest("base64url");
}

function safelyCompare(left: string, right: string) {
    const leftBuffer = Buffer.from(left);
    const rightBuffer = Buffer.from(right);

    return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

export function createSession(session: Omit<Session, "expiresAt">) {
    const payload: StoredSession = {
        ...session,
        expiresAt: Date.now() + 1000 * 60 * 60 * 12,
        version: 1,
    };
    const encodedPayload = encode(JSON.stringify(payload));

    return `${encodedPayload}.${sign(encodedPayload)}`;
}

export function readSession(value?: string) {
    if (!value) return null;

    const [encodedPayload, signature] = value.split(".");
    if (!encodedPayload || !signature || !safelyCompare(signature, sign(encodedPayload))) {
        return null;
    }

    try {
        const session = JSON.parse(decode(encodedPayload)) as StoredSession;

        if (
            session.version !== 1 ||
            (session.role !== "admin" && session.role !== "voter") ||
            typeof session.username !== "string" ||
            typeof session.fullName !== "string" ||
            typeof session.expiresAt !== "number" ||
            session.expiresAt <= Date.now()
        ) {
            return null;
        }

        return session;
    } catch {
        return null;
    }
}

export function createPasswordHash(password: string) {
    const salt = randomBytes(16).toString("hex");
    const hash = scryptSync(password, salt, 64).toString("hex");

    return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, storedHash: string) {
    const [algorithm, salt, expectedHash] = storedHash.split("$");
    if (algorithm !== "scrypt" || !salt || !expectedHash) return false;

    const actualHash = scryptSync(password, salt, 64).toString("hex");
    return safelyCompare(actualHash, expectedHash);
}

export function generatePassword() {
    return randomBytes(15).toString("base64url");
}

export function createVoterUsername(fullName: string) {
    const parts = fullName
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim()
        .split(/\s+/)
        .map((part) => part.replace(/[^a-z0-9]/g, ""))
        .filter(Boolean);

    if (parts.length < 2) {
        throw new Error("Zadejte jméno i příjmení.");
    }

    return `${parts[0]}.${parts.slice(1).join("_")}`.slice(0, 64);
}

export function verifyAdminPassword(password: string) {
    const adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminPassword) return false;
    return safelyCompare(password, adminPassword);
}

export function getAdminUsername() {
    return process.env.ADMIN_USERNAME?.trim().toLowerCase() || "admin";
}