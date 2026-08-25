import { NextResponse } from "next/server";
import { getCurrentBallotsForVoter, getElectionStatuses, NocoDbError } from "@/lib/nocodb";
import { getRequestSession } from "@/lib/session";

export async function GET() {
    const session = await getRequestSession();

    try {
        const statuses = await getElectionStatuses();
        const ballots = session?.role === "voter"
            ? await getCurrentBallotsForVoter(session.username)
            : {};

        return NextResponse.json({
            session: session ? { role: session.role, username: session.username, fullName: session.fullName } : null,
            statuses,
            ballots,
        });
    } catch (error) {
        const message = error instanceof NocoDbError ? error.message : "Nepodařilo se načíst stav voleb.";
        return NextResponse.json({ message }, { status: 503 });
    }
}