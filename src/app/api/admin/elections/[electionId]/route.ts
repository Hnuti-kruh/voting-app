import { NextResponse } from "next/server";
import { findElection } from "@/lib/elections";
import { ElectionStatus, NocoDbError, setElectionStatus } from "@/lib/nocodb";
import { getRequestSession } from "@/lib/session";

type ElectionUpdateRequest = {
    status?: unknown;
};

function isElectionStatus(value: unknown): value is ElectionStatus {
    return value === "preview" || value === "open" || value === "closed";
}

export async function POST(
    request: Request,
    context: { params: Promise<{ electionId: string }> },
) {
    const session = await getRequestSession();
    if (session?.role !== "admin") {
        return NextResponse.json({ message: "Vyžadováno přihlášení administrátora." }, { status: 403 });
    }

    const { electionId } = await context.params;
    if (!findElection(electionId)) {
        return NextResponse.json({ message: "Neznámá volba." }, { status: 404 });
    }

    let payload: ElectionUpdateRequest;
    try {
        payload = (await request.json()) as ElectionUpdateRequest;
    } catch {
        return NextResponse.json({ message: "Neplatný stav volby." }, { status: 400 });
    }

    if (!isElectionStatus(payload.status)) {
        return NextResponse.json({ message: "Neplatný stav volby." }, { status: 400 });
    }

    try {
        await setElectionStatus(electionId, payload.status);
        return NextResponse.json({ status: payload.status });
    } catch (error) {
        const message = error instanceof NocoDbError ? error.message : "Stav volby nelze uložit.";
        return NextResponse.json({ message }, { status: 503 });
    }
}