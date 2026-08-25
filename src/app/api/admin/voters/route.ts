import { NextResponse } from "next/server";
import { createPasswordHash, createVoterUsername, generatePassword } from "@/lib/auth";
import { createVoter, getVoterByUsername, listVoters, NocoDbError, VoterType } from "@/lib/nocodb";
import { getRequestSession } from "@/lib/session";

type CreateVoterRequest = {
    fullName?: unknown;
    voterType?: unknown;
};

function isVoterType(value: unknown): value is VoterType {
    return value === "member" || value === "supporter";
}

function isAdmin(session: Awaited<ReturnType<typeof getRequestSession>>) {
    return session?.role === "admin";
}

export async function GET() {
    if (!isAdmin(await getRequestSession())) {
        return NextResponse.json({ message: "Vyžadováno přihlášení administrátora." }, { status: 403 });
    }

    try {
        return NextResponse.json({ voters: await listVoters() });
    } catch (error) {
        const message = error instanceof NocoDbError ? error.message : "Seznam voličů nelze načíst.";
        return NextResponse.json({ message }, { status: 503 });
    }
}

export async function POST(request: Request) {
    if (!isAdmin(await getRequestSession())) {
        return NextResponse.json({ message: "Vyžadováno přihlášení administrátora." }, { status: 403 });
    }

    let payload: CreateVoterRequest;
    try {
        payload = (await request.json()) as CreateVoterRequest;
    } catch {
        return NextResponse.json({ message: "Neplatná data voliče." }, { status: 400 });
    }

    const fullName = typeof payload.fullName === "string" ? payload.fullName.trim().replace(/\s+/g, " ") : "";
    if (fullName.length < 3 || fullName.length > 120) {
        return NextResponse.json({ message: "Zadejte celé jméno v délce 3 až 120 znaků." }, { status: 400 });
    }

    if (!isVoterType(payload.voterType)) {
        return NextResponse.json({ message: "Zvolte, zda je osoba členka/člen nebo příznivectvo." }, { status: 400 });
    }

    try {
        const username = createVoterUsername(fullName);
        if (await getVoterByUsername(username)) {
            return NextResponse.json({ message: "Toto přihlašovací jméno už existuje." }, { status: 409 });
        }

        const password = generatePassword();
        const voter = await createVoter({
            fullName,
            username,
            passwordHash: createPasswordHash(password),
            voterType: payload.voterType,
        });
        return NextResponse.json({ voter, password }, { status: 201 });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Volkyni nebo voliče nelze vytvořit.";
        return NextResponse.json({ message }, { status: 503 });
    }
}