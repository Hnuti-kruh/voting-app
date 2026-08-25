import { NextResponse } from "next/server";
import { findElection } from "@/lib/elections";
import { getAllCurrentBallotsForElection, getElectionStatuses, getOrCreateTieBreakSeed, listVoters, NocoDbError, voterWeight } from "@/lib/nocodb";
import { getRequestSession } from "@/lib/session";

/** Kvóta dle bodu 2.2.3 jednacího řádu - 80 % podpory hlasujících. */
const QUOTA_PERCENT = 80;

function getTotalMemberCount() {
    const raw = process.env.TOTAL_MEMBER_COUNT;
    const parsed = raw ? Number.parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export async function GET(
    request: Request,
    context: { params: Promise<{ electionId: string }> },
) {
    const session = await getRequestSession();
    if (session?.role !== "voter" && session?.role !== "admin") {
        return NextResponse.json({ message: "Pro zobrazení výsledků se přihlaste." }, { status: 401 });
    }

    const { electionId } = await context.params;
    const election = findElection(electionId);
    if (!election) {
        return NextResponse.json({ message: "Neznámá volba." }, { status: 404 });
    }

    try {
        const statuses = await getElectionStatuses();
        if (statuses[election.id] !== "closed") {
            return NextResponse.json({ message: "Výsledky se zobrazí až po uzavření volby." }, { status: 409 });
        }

        const [ballotRecords, voters, tieBreakSeed] = await Promise.all([
            getAllCurrentBallotsForElection(election.id),
            listVoters(),
            getOrCreateTieBreakSeed(election.id),
        ]);

        const votersByUsername = new Map(voters.map((voter) => [voter.username, voter]));
        const candidateNames = election.candidates.map((candidate) => candidate.name);

        // Anonymizovaný vstup pro klientský výpočet: jen pořadí a váha hlasu,
        // bez jména/loginu voliče - výpočet samotný běží v prohlížeči
        // (src/lib/tally.ts), server dodává jen podklady.
        const ballots = ballotRecords.flatMap((record) => {
            const voter = votersByUsername.get(record.username);
            const validRanking =
                record.ranking.length === candidateNames.length &&
                record.ranking.every((candidate) => candidateNames.includes(candidate)) &&
                new Set(record.ranking).size === candidateNames.length;

            if (!voter) {
                console.error(`Vysledky ${election.id}: hlas voter_key="${record.username}" nema odpovidajici zaznam v tabulce Volici, ignoruji.`);
                return [];
            }
            if (!voter.isActive) {
                console.error(`Vysledky ${election.id}: hlas od "${record.username}" patri deaktivovanemu volicimu/volicce, ignoruji.`);
                return [];
            }
            if (!validRanking) {
                console.error(`Vysledky ${election.id}: hlas od "${record.username}" ma neplatny ranking_json (${JSON.stringify(record.ranking)}), ignoruji.`);
                return [];
            }

            return [{ order: record.ranking, voteWeight: voterWeight(voter.voterType), memberVote: voter.voterType === "member" }];
        });

        const totalActiveMembers = getTotalMemberCount();
        const participatingMembers = ballots.filter((ballot) => ballot.memberVote).length;
        const quorumRatio = !totalActiveMembers ? 0 : participatingMembers / totalActiveMembers;

        return NextResponse.json({
            candidates: candidateNames,
            seats: election.seats,
            quotaPercent: QUOTA_PERCENT,
            allowsSubstitutes: election.allowsSubstitutes,
            ballots: ballots.map(({ order, voteWeight: weight }) => ({ order, voteWeight: weight })),
            tieBreakSeed,
            quorum: {
                required: 0.5,
                ratio: quorumRatio,
                met: totalActiveMembers !== null && quorumRatio >= 0.5 - 1e-9,
                configured: totalActiveMembers !== null,
                participatingMembers,
                totalActiveMembers,
            },
        });
    } catch (error) {
        const message = error instanceof NocoDbError ? error.message : "Podklady pro výsledky se nepodařilo načíst.";
        return NextResponse.json({ message }, { status: 503 });
    }
}
