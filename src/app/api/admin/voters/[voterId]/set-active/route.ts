import { NextResponse } from "next/server";
import { NocoDbError, setVoterActive } from "@/lib/nocodb";
import { getRequestSession } from "@/lib/session";

type SetActiveRequest = {
    active?: unknown;
};

export async function POST(
    request: Request,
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

    let payload: SetActiveRequest;
    try {
        payload = (await request.json()) as SetActiveRequest;
    } catch {
        return NextResponse.json({ message: "Neplatný požadavek." }, { status: 400 });
    }

    if (typeof payload.active !== "boolean") {
        return NextResponse.json({ message: "Neplatný požadavek." }, { status: 400 });
    }

    try {
        await setVoterActive(id, payload.active);
        return NextResponse.json({ active: payload.active });
    } catch (error) {
        const message = error instanceof NocoDbError ? error.message : "Stav voliče nelze změnit.";
        return NextResponse.json({ message }, { status: 503 });
    }
}
