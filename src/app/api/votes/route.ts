import { NextResponse } from "next/server";
import { findElection } from "@/lib/elections";
import { getElectionStatuses, getVoterByUsername, NocoDbError, saveBallot } from "@/lib/nocodb";
import { getRequestSession } from "@/lib/session";

type VoteRequest = {
    electionId?: unknown;
    ranking?: unknown;
};

function isValidRanking(ranking: unknown, candidates: string[]): ranking is string[] {
    return (
        Array.isArray(ranking) &&
        ranking.length === candidates.length &&
        ranking.every((candidate) => typeof candidate === "string") &&
        new Set(ranking).size === candidates.length &&
        ranking.every((candidate) => candidates.includes(candidate))
    );
}

export async function POST(request: Request) {
    const session = await getRequestSession();
    if (session?.role !== "voter") {
        return NextResponse.json({ message: "Pro odevzdání hlasu se přihlaste jako volič nebo volička." }, { status: 401 });
    }

    let payload: VoteRequest;

    try {
        payload = (await request.json()) as VoteRequest;
    } catch {
        return NextResponse.json({ message: "Neplatný formát hlasu." }, { status: 400 });
    }

    const election =
        typeof payload.electionId === "string" ? findElection(payload.electionId) : undefined;

    if (!election || !isValidRanking(payload.ranking, election.candidates.map((candidate) => candidate.name))) {
        return NextResponse.json({ message: "Hlasovací lístek není platný." }, { status: 400 });
    }

    try {
        // Relace muze byt az 12 hodin stara, proto se aktivita voliceho
        // overuje znovu v NocoDB pri kazdem odevzdani hlasu, ne jen pri
        // prihlaseni - deaktivace uz existujici relaci sama neukonci.
        const voter = await getVoterByUsername(session.username);
        if (!voter || !voter.is_active) {
            return NextResponse.json({ message: "Váš účet byl deaktivován, hlas nelze odevzdat." }, { status: 403 });
        }

        const statuses = await getElectionStatuses();
        if (statuses[election.id] !== "open") {
            return NextResponse.json({ message: "Tato volba nyní není otevřená pro hlasování." }, { status: 409 });
        }

        await saveBallot({ electionId: election.id, username: session.username, ranking: payload.ranking });
        return NextResponse.json({ message: "Hlas byl uložen. Do uzavření volby jej můžete změnit." });
    } catch (error) {
        const message =
            error instanceof NocoDbError
                ? error.message
                : "Hlas se nepodařilo uložit. Zkuste to prosím znovu.";
        return NextResponse.json({ message }, { status: 503 });
    }
}