import { NextResponse } from "next/server";
import { createSession, getAdminUsername, SESSION_COOKIE, verifyAdminPassword, verifyPassword } from "@/lib/auth";
import { getVoterByUsername, NocoDbError } from "@/lib/nocodb";

type LoginRequest = {
    username?: unknown;
    password?: unknown;
};

function withSessionCookie(response: NextResponse, session: string) {
    response.cookies.set(SESSION_COOKIE, session, {
        httpOnly: true,
        maxAge: 60 * 60 * 12,
        path: "/",
        sameSite: "strict",
        secure: process.env.NODE_ENV === "production",
    });
    return response;
}

export async function POST(request: Request) {
    let payload: LoginRequest;

    try {
        payload = (await request.json()) as LoginRequest;
    } catch {
        return NextResponse.json({ message: "Neplatné přihlašovací údaje." }, { status: 400 });
    }

    const username = typeof payload.username === "string" ? payload.username.trim().toLowerCase() : "";
    const password = typeof payload.password === "string" ? payload.password : "";
    if (!username || !password) {
        return NextResponse.json({ message: "Vyplňte přihlašovací jméno a heslo." }, { status: 400 });
    }

    if (username === getAdminUsername() && verifyAdminPassword(password)) {
        return withSessionCookie(
            NextResponse.json({ role: "admin", username, fullName: "Administrace" }),
            createSession({ role: "admin", username, fullName: "Administrace" }),
        );
    }

    try {
        const voter = await getVoterByUsername(username);
        if (!voter || !voter.is_active || !verifyPassword(password, voter.password_hash)) {
            return NextResponse.json({ message: "Přihlašovací údaje nejsou platné." }, { status: 401 });
        }

        if (!Number.isFinite(voter.Id)) {
            console.error(`Prihlaseni voliceho ${username}: NocoDB vratilo zaznam bez platneho Id.`, voter);
            return NextResponse.json(
                { message: "Účet voličky/voliče má v NocoDB neplatný záznam (chybí Id). Zkontrolujte nastavení tabulky Voliči." },
                { status: 503 },
            );
        }

        return withSessionCookie(
            NextResponse.json({ role: "voter", username: voter.username, fullName: voter.full_name }),
            createSession({ role: "voter", voterId: voter.Id, username: voter.username, fullName: voter.full_name }),
        );
    } catch (error) {
        const message = error instanceof NocoDbError ? error.message : "Přihlášení se nepodařilo ověřit.";
        return NextResponse.json({ message }, { status: 503 });
    }
}