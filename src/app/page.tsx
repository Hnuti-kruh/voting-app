"use client";

import { FormEvent, useEffect, useState } from "react";
import {
    BarChart3,
    Check,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    Copy,
    ExternalLink,
    KeyRound,
    LoaderCircle,
    LockKeyhole,
    LogIn,
    LogOut,
    MessageCircle,
    Play,
    Plus,
    ShieldCheck,
    Square,
    UserCheck,
    UserRound,
    UserX,
} from "lucide-react";
import { ELECTIONS } from "@/lib/elections";
import { Ballot, computeTally, TallyResult } from "@/lib/tally";

type ElectionStatus = "preview" | "open" | "closed";
type VoterType = "member" | "supporter";
type Session = { role: "admin" | "voter"; username: string; fullName: string };
type Voter = { id: number; fullName: string; username: string; isActive: boolean; voterType: VoterType };
type Credentials = { fullName: string; username: string; password: string };

type QuorumInfo = {
    required: number;
    ratio: number;
    met: boolean;
    configured: boolean;
    participatingMembers: number;
    totalActiveMembers: number | null;
};
type ResultsInput = {
    candidates: string[];
    seats: number;
    quotaPercent: number;
    allowsSubstitutes: boolean;
    ballots: Ballot[];
    quorum: QuorumInfo;
    tieBreakSeed: string;
};
type ElectedWithTerm = { candidate: string; termYears: number };
type StoredResult = { input: ResultsInput; tally: TallyResult; electedWithTerms: ElectedWithTerm[] };

/**
 * Spodni polovina zvolenych (v poradi, ve kterem dosahly kvoty) dostava
 * zkraceny jednolety mandat, aby se pri pristim cyklu prevolovala jen cast
 * obsazenych mandatu (postupna rotace). Horni polovina dostava plny
 * mandat. Rozhodnuti z konverzace se zadavatelem, neni to v jednacim radu.
 */
const FULL_TERM_YEARS = 2;

function assignTermYears(elected: string[]): ElectedWithTerm[] {
    const shortTermCount = Math.floor(elected.length / 2);
    return elected.map((candidate, index) => {
        const rankFromBottom = elected.length - 1 - index;
        const termYears = rankFromBottom < shortTermCount ? 1 : FULL_TERM_YEARS;
        return { candidate, termYears };
    });
}

function voterTypeLabel(voterType: VoterType) {
    return voterType === "member" ? "Členka/člen" : "Příznivkyně/příznivec";
}

function shuffleRanking(candidates: string[]) {
    const shuffled = [...candidates];

    for (let index = shuffled.length - 1; index > 0; index -= 1) {
        const swapIndex = Math.floor(Math.random() * (index + 1));
        [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
    }

    return shuffled;
}

function createInitialRankings() {
    return Object.fromEntries(
        ELECTIONS.map((election) => [
            election.id,
            election.candidates.map((candidate) => candidate.name),
        ]),
    ) as Record<string, string[]>;
}

function statusLabel(status: ElectionStatus) {
    return { preview: "Náhled", open: "Otevřeno", closed: "Uzavřeno" }[status];
}

export default function Home() {
    const [selectedElectionId, setSelectedElectionId] = useState(ELECTIONS[0].id);
    const [rankingsByElection, setRankingsByElection] = useState<Record<string, string[]>>(createInitialRankings);
    const [statuses, setStatuses] = useState<Record<string, ElectionStatus>>({});
    const [ballots, setBallots] = useState<Record<string, string[]>>({});
    const [session, setSession] = useState<Session | null>();
    const [voters, setVoters] = useState<Voter[]>([]);
    const [loginUsername, setLoginUsername] = useState("");
    const [loginPassword, setLoginPassword] = useState("");
    const [newVoterName, setNewVoterName] = useState("");
    const [newVoterType, setNewVoterType] = useState<VoterType>("member");
    const [credentials, setCredentials] = useState<Credentials>();
    const [message, setMessage] = useState<{ type: "error" | "success"; text: string }>();
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isManaging, setIsManaging] = useState(false);
    const [resultsByElection, setResultsByElection] = useState<Record<string, StoredResult>>({});
    const [visibleResultsElectionId, setVisibleResultsElectionId] = useState<string | null>(null);
    const [isLoadingResults, setIsLoadingResults] = useState(false);
    const [auditExpanded, setAuditExpanded] = useState(false);
    const [copiedField, setCopiedField] = useState<string | null>(null);
    const election = ELECTIONS.find((item) => item.id === selectedElectionId) ?? ELECTIONS[0];
    const ranking = rankingsByElection[election.id] ?? [];
    const electionStatus = statuses[election.id] ?? "preview";
    const isVoter = session?.role === "voter";
    const canVote = isVoter && electionStatus === "open";
    const statusBanner = {
        preview: {
            icon: <LockKeyhole size={20} />,
            title: "Náhled — hlasování ještě nezačalo",
            hint: "Kandidátky a rozpravu si můžeš prohlédnout, hlas zatím nelze odevzdat.",
        },
        open: {
            icon: <Play size={20} />,
            title: "Hlasování je otevřené",
            hint: "Seřaď kandidátky podle preference a odevzdej svůj hlas. Do uzavření volby ho můžeš změnit.",
        },
        closed: {
            icon: <Square size={18} />,
            title: "Hlasování bylo uzavřeno",
            hint: "Hlas už nelze odevzdat ani změnit.",
        },
    }[electionStatus];
    const currentResults = resultsByElection[election.id];

    useEffect(() => {
        async function loadSession() {
            try {
                const response = await fetch("/api/session", { cache: "no-store" });
                const data = (await response.json()) as {
                    session?: Session | null;
                    statuses?: Record<string, ElectionStatus>;
                    ballots?: Record<string, string[]>;
                    message?: string;
                };

                if (!response.ok) {
                    setMessage({ type: "error", text: data.message ?? "Nelze načíst stav hlasování." });
                    setSession(null);
                    return;
                }

                const currentBallots = data.ballots ?? {};
                setSession(data.session ?? null);
                setStatuses(data.statuses ?? {});
                setBallots(currentBallots);
                setRankingsByElection(
                    Object.fromEntries(
                        ELECTIONS.map((item) => [
                            item.id,
                            currentBallots[item.id] ?? shuffleRanking(item.candidates.map((candidate) => candidate.name)),
                        ]),
                    ),
                );
            } catch {
                setMessage({ type: "error", text: "Spojení se serverem se nezdařilo." });
                setSession(null);
            }
        }

        void loadSession();
    }, []);

    useEffect(() => {
        async function loadVoters() {
            if (session?.role !== "admin") return;

            const response = await fetch("/api/admin/voters", { cache: "no-store" });
            const data = (await response.json()) as { voters?: Voter[]; message?: string };
            if (response.ok) {
                setVoters(data.voters ?? []);
            } else {
                setMessage({ type: "error", text: data.message ?? "Nelze načíst voliče." });
            }
        }

        void loadVoters();
    }, [session]);

    function selectElection(electionId: string) {
        setSelectedElectionId(electionId);
        setMessage(undefined);
    }

    function moveCandidate(index: number, direction: -1 | 1) {
        if (!canVote) return;
        const targetIndex = index + direction;
        if (targetIndex < 0 || targetIndex >= ranking.length) return;
        const nextRanking = [...ranking];
        [nextRanking[index], nextRanking[targetIndex]] = [nextRanking[targetIndex], nextRanking[index]];
        setRankingsByElection((currentRankings) => ({ ...currentRankings, [election.id]: nextRanking }));
    }

    async function submitLogin(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setMessage(undefined);
        setIsSubmitting(true);

        try {
            const response = await fetch("/api/auth/login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username: loginUsername, password: loginPassword }),
            });
            const data = (await response.json()) as { message?: string };
            if (!response.ok) {
                setMessage({ type: "error", text: data.message ?? "Přihlášení se nezdařilo." });
                return;
            }

            window.location.reload();
        } catch {
            setMessage({ type: "error", text: "Spojení se serverem se nezdařilo." });
        } finally {
            setIsSubmitting(false);
        }
    }

    async function logout() {
        await fetch("/api/auth/logout", { method: "POST" });
        window.location.reload();
    }

    async function submitVote(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setMessage(undefined);
        setIsSubmitting(true);

        try {
            const response = await fetch("/api/votes", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ electionId: election.id, ranking }),
            });
            const data = (await response.json()) as { message?: string };
            setMessage({
                type: response.ok ? "success" : "error",
                text: data.message ?? "Nepodařilo se načíst odpověď serveru.",
            });
            if (response.ok) {
                setBallots((currentBallots) => ({ ...currentBallots, [election.id]: ranking }));
            }
        } catch {
            setMessage({ type: "error", text: "Spojení se serverem se nezdařilo." });
        } finally {
            setIsSubmitting(false);
        }
    }

    async function setElectionStatus(status: ElectionStatus) {
        setMessage(undefined);
        setIsManaging(true);

        try {
            const response = await fetch(`/api/admin/elections/${election.id}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status }),
            });
            const data = (await response.json()) as { message?: string };
            if (!response.ok) {
                setMessage({ type: "error", text: data.message ?? "Stav volby nelze změnit." });
                return;
            }
            setStatuses((currentStatuses) => ({ ...currentStatuses, [election.id]: status }));
            setMessage({ type: "success", text: `Volba je nyní ve stavu: ${statusLabel(status)}.` });
        } catch {
            setMessage({ type: "error", text: "Spojení se serverem se nezdařilo." });
        } finally {
            setIsManaging(false);
        }
    }

    async function createVoter(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setMessage(undefined);
        setCredentials(undefined);
        setIsManaging(true);

        try {
            const response = await fetch("/api/admin/voters", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ fullName: newVoterName, voterType: newVoterType }),
            });
            const data = (await response.json()) as { voter?: Voter; password?: string; message?: string };
            if (!response.ok || !data.voter || !data.password) {
                setMessage({ type: "error", text: data.message ?? "Voliče nelze vytvořit." });
                return;
            }

            const voter = data.voter;
            const password = data.password;
            setVoters((currentVoters) => [...currentVoters, voter].sort((left, right) => left.fullName.localeCompare(right.fullName, "cs")));
            setCredentials({ fullName: voter.fullName, username: voter.username, password });
            setNewVoterName("");
            setNewVoterType("member");
        } catch {
            setMessage({ type: "error", text: "Spojení se serverem se nezdařilo." });
        } finally {
            setIsManaging(false);
        }
    }

    async function resetPassword(voter: Voter) {
        setMessage(undefined);
        setCredentials(undefined);

        if (!Number.isInteger(voter.id) || voter.id < 1) {
            setMessage({ type: "error", text: `Záznam voliče "${voter.fullName}" má neplatné ID (${voter.id}). Načtěte stránku znovu; pokud problém přetrvá, smažte a znovu založte tuto osobu v NocoDB.` });
            return;
        }

        setIsManaging(true);

        try {
            const response = await fetch(`/api/admin/voters/${voter.id}/reset-password`, { method: "POST" });
            const data = (await response.json()) as { password?: string; message?: string };
            if (!response.ok || !data.password) {
                setMessage({ type: "error", text: data.message ?? "Heslo nelze obnovit." });
                return;
            }
            setCredentials({ fullName: voter.fullName, username: voter.username, password: data.password });
        } catch {
            setMessage({ type: "error", text: "Spojení se serverem se nezdařilo." });
        } finally {
            setIsManaging(false);
        }
    }

    async function toggleVoterActive(voter: Voter) {
        setMessage(undefined);

        if (!Number.isInteger(voter.id) || voter.id < 1) {
            setMessage({ type: "error", text: `Záznam voliče "${voter.fullName}" má neplatné ID (${voter.id}). Načtěte stránku znovu.` });
            return;
        }

        const nextActive = !voter.isActive;
        setIsManaging(true);

        try {
            const response = await fetch(`/api/admin/voters/${voter.id}/set-active`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ active: nextActive }),
            });
            const data = (await response.json()) as { active?: boolean; message?: string };
            if (!response.ok || typeof data.active !== "boolean") {
                setMessage({ type: "error", text: data.message ?? "Stav voliče nelze změnit." });
                return;
            }
            setVoters((currentVoters) =>
                currentVoters.map((item) => (item.id === voter.id ? { ...item, isActive: data.active! } : item)),
            );
            setMessage({
                type: "success",
                text: nextActive ? `${voter.fullName} je znovu aktivní.` : `${voter.fullName} byl/a deaktivován/a a nemůže se přihlásit ani hlasovat.`,
            });
        } catch {
            setMessage({ type: "error", text: "Spojení se serverem se nezdařilo." });
        } finally {
            setIsManaging(false);
        }
    }

    async function loadResults() {
        setMessage(undefined);
        setIsLoadingResults(true);

        try {
            const response = await fetch(`/api/results/${election.id}`, { cache: "no-store" });
            const data = (await response.json()) as ResultsInput & { message?: string };
            if (!response.ok) {
                setMessage({ type: "error", text: data.message ?? "Podklady pro výsledky se nepodařilo načíst." });
                return;
            }

            // Cely vypocet bezi tady v prohlizeci (src/lib/tally.ts), server
            // jen dodal anonymizovana data (poradi + vaha hlasu, bez jmena).
            const tally = computeTally({
                candidates: data.candidates,
                ballots: data.ballots,
                seats: data.seats,
                quotaPercent: data.quotaPercent,
                allowsSubstitutes: data.allowsSubstitutes,
                seed: data.tieBreakSeed,
            });
            const electedWithTerms = assignTermYears(tally.mandates.elected);

            setResultsByElection((current) => ({ ...current, [election.id]: { input: data, tally, electedWithTerms } }));
            setVisibleResultsElectionId(election.id);
        } catch {
            setMessage({ type: "error", text: "Spojení se serverem se nezdařilo." });
        } finally {
            setIsLoadingResults(false);
        }
    }

    async function copyText(value: string, field: string) {
        try {
            await navigator.clipboard.writeText(value);
            setCopiedField(field);
            setTimeout(() => setCopiedField((current) => (current === field ? null : current)), 1500);
        } catch {
            setMessage({ type: "error", text: "Kopírování do schránky selhalo, zkopírujte text ručně." });
        }
    }

    function toggleResults() {
        if (visibleResultsElectionId === election.id) {
            setVisibleResultsElectionId(null);
            return;
        }
        if (resultsByElection[election.id]) {
            setVisibleResultsElectionId(election.id);
            return;
        }
        void loadResults();
    }

    return (
        <main>
            <div className="app-shell">
                <header className="topbar">
                    <a className="brand" href="#hlasovani" aria-label="Hnutí Kruh, hlasování">
                        <span className="brand-logo" aria-hidden="true" />
                        <span className="brand-label">Hlasování</span>
                    </a>
                    {session && (
                        <div className="account-bar">
                            <span className="term">Volby 2026</span>
                            <button className="logout-button" onClick={logout} title="Odhlásit" type="button">
                                <LogOut size={16} />
                                Odhlásit
                            </button>
                        </div>
                    )}
                </header>

                {session === undefined ? (
                    <section className="auth-gate">
                        <div className="panel-loading"><LoaderCircle className="spin" size={20} /> Načítám volební místnost</div>
                    </section>
                ) : !session ? (
                    <section className="auth-gate" id="hlasovani">
                        <div className="auth-card">
                            <p className="eyebrow">Volební místnost</p>
                            <div className="secure-label"><LockKeyhole size={17} /> Přihlášení</div>
                            <h2>Vstoupit do hlasování</h2>
                            <p>Pro vstup do hlasování Hnutí Kruh se přihlas údaji, které ti předal administrátor.</p>
                            <form onSubmit={submitLogin}>
                                <label htmlFor="username">Přihlašovací jméno</label>
                                <input autoComplete="username" id="username" onChange={(event) => setLoginUsername(event.target.value)} placeholder="jmeno.prijmeni" required value={loginUsername} />
                                <label htmlFor="password">Heslo</label>
                                <input autoComplete="current-password" id="password" onChange={(event) => setLoginPassword(event.target.value)} required type="password" value={loginPassword} />
                                <button className="submit-button" disabled={isSubmitting} type="submit">
                                    {isSubmitting ? <LoaderCircle className="spin" size={18} /> : <LogIn size={18} />}
                                    {isSubmitting ? "Přihlašuji" : "Přihlásit"}
                                </button>
                            </form>
                            {message && <p className={`status ${message.type}`} role="status">{message.text}</p>}
                        </div>
                    </section>
                ) : (
                    <>
                        <section className="intro" id="hlasovani">
                            <p className="eyebrow">Volební místnost</p>
                            <h1>Hlasování o obsazení funkcí</h1>
                            <p>Seřaď kandidátky podle své preference. První pozice znamená nejsilnější podporu.</p>
                        </section>

                        <nav className="election-tabs" aria-label="Volby">
                            {ELECTIONS.map((item, index) => (
                                <button
                                    className={item.id === election.id ? "election-tab active" : "election-tab"}
                                    key={item.id}
                                    onClick={() => selectElection(item.id)}
                                    type="button"
                                >
                                    <span className="tab-number">0{index + 1}</span>
                                    {item.shortTitle}
                                </button>
                            ))}
                        </nav>

                        <section className="ballot-layout" aria-labelledby="election-title">
                            <div className="ballot-panel">
                                <div className={`election-status-banner ${electionStatus}`}>
                                    <span className="status-icon" aria-hidden="true">{statusBanner.icon}</span>
                                    <div className="status-copy">
                                        <strong>{statusBanner.title}</strong>
                                        <span>{statusBanner.hint}</span>
                                    </div>
                                </div>
                                <div className="panel-heading">
                                    <div>
                                        <p className="eyebrow">Vybraná volba</p>
                                        <h2 id="election-title">{election.title}</h2>
                                        <p>{election.body}</p>
                                        <p className="election-description">{election.description}</p>
                                        <p className="election-schedule">{election.schedule}</p>
                                        <a className="discussion-link" href={election.discussionUrl} rel="noreferrer" target="_blank">
                                            <MessageCircle size={17} />
                                            Otevřít rozpravu
                                            <ExternalLink size={15} />
                                        </a>
                                    </div>
                                    <div className="rules" aria-label="Podmínky hlasování">
                                        <span>kvórum 50 %</span>
                                        <span>kvóta 80 %</span>
                                    </div>
                                </div>

                                <ol className="ranking-list" aria-label="Pořadí kandidátek">
                                    {ranking.map((candidate, index) => {
                                        const candidateProfile = election.candidates.find((item) => item.name === candidate);
                                        return (
                                            <li className="ranking-row" key={candidate}>
                                                <span className="rank" aria-label={`Preference ${index + 1}`}>{index + 1}</span>
                                                {candidateProfile && (
                                                    <a className="candidate-name" href={candidateProfile.profileUrl} rel="noreferrer" target="_blank">
                                                        {candidate}
                                                        <ExternalLink aria-hidden="true" size={15} />
                                                    </a>
                                                )}
                                                <div className="rank-actions">
                                                    <button aria-label={`Posunout ${candidate} výše`} className="icon-button" disabled={!canVote || index === 0} onClick={() => moveCandidate(index, -1)} title="Posunout výše" type="button">
                                                        <ChevronUp size={18} strokeWidth={2.3} />
                                                    </button>
                                                    <button aria-label={`Posunout ${candidate} níže`} className="icon-button" disabled={!canVote || index === ranking.length - 1} onClick={() => moveCandidate(index, 1)} title="Posunout níže" type="button">
                                                        <ChevronDown size={18} strokeWidth={2.3} />
                                                    </button>
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ol>
                            </div>

                            <aside className="vote-panel">
                                {session.role === "voter" ? (
                                    <>
                                        <div className="secure-label"><UserRound size={17} /> Přihlášený volič</div>
                                        <h2>{session.fullName}</h2>
                                        {electionStatus === "open" ? (
                                            <>
                                                <p>Lístek můžete odevzdat a až do uzavření volby upravovat.</p>
                                                <form onSubmit={submitVote}>
                                                    <button className="submit-button" disabled={isSubmitting} type="submit">
                                                        {isSubmitting ? <LoaderCircle className="spin" size={18} /> : <CheckCircle2 size={18} />}
                                                        {ballots[election.id] ? "Uložit změnu hlasu" : "Odevzdat hlas"}
                                                    </button>
                                                </form>
                                            </>
                                        ) : (
                                            <p className="state-message">
                                                {electionStatus === "preview"
                                                    ? "Volba zatím není otevřená. Lístek si můžete prohlédnout."
                                                    : "Volba byla uzavřena; hlas už nelze změnit."}
                                            </p>
                                        )}
                                        {ballots[election.id] && (
                                            <p className="vote-summary"><strong>Váš aktuální hlas:</strong> {ballots[election.id].join(" · ")}</p>
                                        )}
                                        {electionStatus === "closed" && (
                                            <button className="secondary-button results-toggle" disabled={isLoadingResults} onClick={toggleResults} type="button">
                                                {isLoadingResults ? <LoaderCircle className="spin" size={16} /> : <BarChart3 size={16} />}
                                                {visibleResultsElectionId === election.id ? "Skrýt výsledky" : "Zobrazit výsledky"}
                                            </button>
                                        )}
                                    </>
                                ) : (
                                    <>
                                        <div className="secure-label"><ShieldCheck size={17} /> Administrace</div>
                                        <h2>Stav vybrané volby</h2>
                                        <p>Voliči mohou odevzdávat a měnit hlas pouze ve stavu &bdquo;Otevřeno&rdquo;.</p>
                                        <div className="admin-state-actions">
                                            <button className="secondary-button" disabled={isManaging || electionStatus === "preview"} onClick={() => setElectionStatus("preview")} type="button"><LockKeyhole size={16} /> Náhled</button>
                                            <button className="open-button" disabled={isManaging || electionStatus === "open"} onClick={() => setElectionStatus("open")} type="button"><Play size={16} /> Otevřít</button>
                                            <button className="secondary-button" disabled={isManaging || electionStatus === "closed"} onClick={() => setElectionStatus("closed")} type="button"><Square size={15} /> Uzavřít</button>
                                        </div>
                                        {electionStatus === "closed" && (
                                            <button className="secondary-button results-toggle" disabled={isLoadingResults} onClick={toggleResults} type="button">
                                                {isLoadingResults ? <LoaderCircle className="spin" size={16} /> : <BarChart3 size={16} />}
                                                {visibleResultsElectionId === election.id ? "Skrýt výsledky" : "Zobrazit výsledky"}
                                            </button>
                                        )}
                                    </>
                                )}
                                {message && <p className={`status ${message.type}`} role="status">{message.text}</p>}
                            </aside>
                        </section>

                        {visibleResultsElectionId === election.id && currentResults && (
                            <section className="results-panel" aria-labelledby="results-title">
                                <div className="results-heading">
                                    <p className="eyebrow">Výsledek volby</p>
                                    <h2 id="results-title">{election.title}</h2>
                                    {!currentResults.input.quorum.configured ? (
                                        <p className="status error">
                                            Kvórum nelze ověřit - v .env chybí TOTAL_MEMBER_COUNT (celkový počet členek/členů). Bez toho nelze volbu vyhodnotit.
                                        </p>
                                    ) : !currentResults.input.quorum.met ? (
                                        <p className="status error">
                                            Kvórum 50 % účasti členstva nebylo splněno (účast {Math.round(currentResults.input.quorum.ratio * 100)} %,
                                            {" "}{currentResults.input.quorum.participatingMembers} z {currentResults.input.quorum.totalActiveMembers} členek/členů).
                                            Hlasování je podle jednacího řádu neplatné - výsledek se nevyhlašuje.
                                            {session.role === "admin" && " Hlasování můžete znovu otevřít tlačítkem „Otevřít“ v panelu Administrace."}
                                        </p>
                                    ) : (
                                        <p className="status success">
                                            Kvórum 50 % účasti členstva splněno (účast {Math.round(currentResults.input.quorum.ratio * 100)} %,
                                            {" "}{currentResults.input.quorum.participatingMembers} z {currentResults.input.quorum.totalActiveMembers} členek/členů).
                                        </p>
                                    )}
                                </div>

                                {currentResults.input.quorum.configured && currentResults.input.quorum.met && (
                                    <>
                                        <div className="results-summary">
                                            <div className="results-block">
                                                <h3>Zvolení (mandáty: {election.seats})</h3>
                                                <ol className="results-list">
                                                    {currentResults.electedWithTerms.map((entry) => (
                                                        <li key={entry.candidate}>
                                                            {entry.candidate}
                                                            <span className="term-badge">{entry.termYears === 1 ? "zkrácený mandát, 1 rok" : `plný mandát, ${entry.termYears} roky`}</span>
                                                        </li>
                                                    ))}
                                                </ol>
                                                <p className="results-meta">
                                                    Kandidátky zvolené později (nižší v pořadí) mají kratší mandát a budou se převolovat jako první, aby se vždy obměňovala jen část obsazených míst.
                                                </p>
                                            </div>

                                            {currentResults.tally.substitutes && (
                                                <div className="results-block">
                                                    <h3>Náhradnice/náhradníci</h3>
                                                    {currentResults.tally.substitutes.elected.length === 0 ? (
                                                        <p>Žádné další kandidátky nezbyly.</p>
                                                    ) : (
                                                        <ol className="results-list">
                                                            {currentResults.tally.substitutes.elected.map((name) => (
                                                                <li key={name}>{name}</li>
                                                            ))}
                                                        </ol>
                                                    )}
                                                </div>
                                            )}
                                        </div>

                                        <p className="results-meta">
                                            Kvóta: {currentResults.tally.quota.toFixed(3)} hlasu z celkové váhy {currentResults.tally.totalWeight.toFixed(3)} ({currentResults.input.ballots.length} lístků).
                                        </p>
                                    </>
                                )}

                                <button className="secondary-button" onClick={() => setAuditExpanded((current) => !current)} type="button">
                                    {auditExpanded ? "Skrýt postup výpočtu" : "Rozbalit postup výpočtu (audit)"}
                                </button>

                                {auditExpanded && (
                                    <div className="audit-trail">
                                        <h3>Mandáty - postup výpočtu (upravené STV shora)</h3>
                                        {currentResults.tally.mandates.steps.map((step, index) => (
                                            <div className="audit-round" key={`mandate-${index}`}>
                                                <div className="audit-round-heading">
                                                    <strong>{step.title}</strong>
                                                </div>
                                                <table className="audit-table">
                                                    <thead>
                                                        <tr><th>Kandidátka</th><th>Podpora</th></tr>
                                                    </thead>
                                                    <tbody>
                                                        {step.totals.map((entry) => (
                                                            <tr className={entry.support >= currentResults.tally.quota - 1e-9 ? "elected-row" : undefined} key={entry.candidate}>
                                                                <td>{entry.candidate}</td>
                                                                <td>{entry.support.toFixed(3)}</td>
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                                <p className="audit-note">{step.note}</p>
                                            </div>
                                        ))}

                                        {currentResults.tally.substitutes && (
                                            <>
                                                <h3>Náhradnictví - postup výpočtu</h3>
                                                {currentResults.tally.substitutes.steps.map((step, index) => (
                                                    <div className="audit-round" key={`substitute-${index}`}>
                                                        <div className="audit-round-heading">
                                                            <strong>{step.title}</strong>
                                                        </div>
                                                        <table className="audit-table">
                                                            <thead>
                                                                <tr><th>Kandidátka</th><th>Podpora</th></tr>
                                                            </thead>
                                                            <tbody>
                                                                {step.totals.map((entry) => (
                                                                    <tr className={entry.support >= currentResults.tally.quota - 1e-9 ? "elected-row" : undefined} key={entry.candidate}>
                                                                        <td>{entry.candidate}</td>
                                                                        <td>{entry.support.toFixed(3)}</td>
                                                                    </tr>
                                                                ))}
                                                            </tbody>
                                                        </table>
                                                        <p className="audit-note">{step.note}</p>
                                                    </div>
                                                ))}
                                            </>
                                        )}
                                    </div>
                                )}
                            </section>
                        )}

                        {session.role === "admin" && (
                            <section className="admin-panel" aria-labelledby="admin-title">
                                <div className="admin-heading">
                                    <p className="eyebrow">Správa přístupu</p>
                                    <h2 id="admin-title">Voliči</h2>
                                    <p>Heslo se zobrazí jen při založení nebo obnovení. Do NocoDB se ukládá pouze jeho hash.</p>
                                </div>
                                <div className="admin-grid">
                                    <form className="voter-form" onSubmit={createVoter}>
                                        <label htmlFor="full-name">Jméno a příjmení</label>
                                        <input id="full-name" onChange={(event) => setNewVoterName(event.target.value)} placeholder="Jana Nováková" required value={newVoterName} />
                                        <label htmlFor="voter-type">Typ voličky/voliče</label>
                                        <select id="voter-type" onChange={(event) => setNewVoterType(event.target.value as VoterType)} value={newVoterType}>
                                            <option value="member">Členka/člen</option>
                                            <option value="supporter">Příznivkyně/příznivec</option>
                                        </select>
                                        <button className="submit-button" disabled={isManaging} type="submit"><Plus size={18} /> Přidat voliče</button>
                                    </form>
                                    {credentials && (
                                        <div className="credentials" role="status">
                                            <strong>Předejte bezpečnou cestou</strong>
                                            <span>{credentials.fullName}</span>
                                            <code>
                                                login: {credentials.username}
                                                <button aria-label="Kopírovat login" className="copy-button" onClick={() => copyText(credentials.username, "username")} type="button">
                                                    {copiedField === "username" ? <Check size={14} /> : <Copy size={14} />}
                                                </button>
                                            </code>
                                            <code>
                                                heslo: {credentials.password}
                                                <button aria-label="Kopírovat heslo" className="copy-button" onClick={() => copyText(credentials.password, "password")} type="button">
                                                    {copiedField === "password" ? <Check size={14} /> : <Copy size={14} />}
                                                </button>
                                            </code>
                                        </div>
                                    )}
                                </div>
                                <div className="voter-list" aria-label="Seznam voličů">
                                    {voters.length === 0 ? <p>Zatím nejsou přidaní žádní voliči.</p> : voters.map((voter) => (
                                        <div className={voter.isActive ? "voter-row" : "voter-row voter-row-inactive"} key={voter.id}>
                                            <div>
                                                <strong>{voter.fullName}</strong>
                                                <span>{voter.username} · {voterTypeLabel(voter.voterType)}{!voter.isActive && " · deaktivováno/a"}</span>
                                            </div>
                                            <div className="voter-row-actions">
                                                <button className="reset-button" disabled={isManaging} onClick={() => resetPassword(voter)} type="button"><KeyRound size={16} /> Obnovit heslo</button>
                                                <button className="reset-button" disabled={isManaging} onClick={() => toggleVoterActive(voter)} type="button">
                                                    {voter.isActive ? <><UserX size={16} /> Deaktivovat</> : <><UserCheck size={16} /> Aktivovat</>}
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </section>
                        )}
                    </>
                )}
            </div>

            <footer className="site-footer">
                    <div className="footer-shell">
                        <div className="footer-grid">
                            <div className="footer-brand">
                                <a href="https://www.hnutikruh.cz/" rel="noreferrer" target="_blank"><span className="brand-logo" aria-label="Hnutí Kruh" /></a>
                                <div className="social-links">
                                    <a href="https://witter.cz/@Hnutikruh" rel="noreferrer" target="_blank">Mastodon</a>
                                    <a href="https://bsky.app/profile/hnutikruh.bsky.social" rel="noreferrer" target="_blank">BlueSky</a>
                                    <a href="https://threads.net/@HnutiKruh" rel="noreferrer" target="_blank">Threads</a>
                                    <a href="https://instagram.com/HnutiKruh" rel="noreferrer" target="_blank">Instagram</a>
                                </div>
                            </div>
                            <div>
                                <strong>Transparentnost</strong>
                                <a href="https://www.hnutikruh.cz/financovani" rel="noreferrer" target="_blank">Financování a smlouvy</a>
                                <a href="https://www.hnutikruh.cz/kontakt" rel="noreferrer" target="_blank">Kontakt</a>
                                <a href="https://www.hnutikruh.cz/grafika" rel="noreferrer" target="_blank">Grafika</a>
                                <a href="https://www.hnutikruh.cz/assets/docs/stanovy_kruh.pdf" rel="noreferrer" target="_blank">Stanovy</a>
                            </div>
                            <div className="footer-contacts">
                                <strong>Kontakt</strong>
                                <p>Info <span>|</span> <a href="mailto:info@hnutikruh.cz">info@hnutikruh.cz</a> <span>|</span> <a href="tel:+420724020585">+420 724 020 585</a></p>
                                <p>Klára Kadár <span>|</span> <a href="mailto:klara.kadar@hnutikruh.cz">klara.kadar@hnutikruh.cz</a></p>
                                <p>Marta Martinová <span>|</span> <a href="mailto:marta.martinova@hnutikruh.cz">marta.martinova@hnutikruh.cz</a></p>
                            </div>
                        </div>
                        <div className="footer-legal">Copy, right? @{new Date().getFullYear()} Hnutí kruh <span>|</span> <a href="https://www.hnutikruh.cz/organisation/legal" rel="noreferrer" target="_blank">Zásady ochrany osobních údajů</a> <span>|</span> Zadavatel &amp; Zpracovatel: Hnutí Kruh</div>
                    </div>
                </footer>
        </main>
    );
}
