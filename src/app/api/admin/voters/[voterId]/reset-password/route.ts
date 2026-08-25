import { NextResponse } from "next/server";
import { createPasswordHash, generatePassword } from "@/lib/auth";
import { NocoDbError, resetVoterPassword } from "@/lib/nocodb";
import { getRequestSession } from "@/lib/session";

export async function POST(
    _request: Request,
    context: { params: Promise<{ voterId: string }> },
) {
    const session = await getRequestSession();
    if (session?.role !== "admin") {
        return NextResponse.json({ message: "Vyžadováno přihlášení administrátora." }, { status: 403 });
    }

    const { voterId } = await context.params;
    const id = Number(voterId);
    if (!Number.isInteger(id) || id < 1) {
        return NextResponse.json({ message: "Neplatný volič." }, { status: 400 });
    }

    try {
        const password = generatePassword();
        await resetVoterPassword(id, createPasswordHash(password));
        return NextResponse.json({ password });
    } catch (error) {
        const message = error instanceof NocoDbError ? error.message : "Heslo nelze obnovit.";
        return NextResponse.json({ message }, { status: 503 });
    }
}