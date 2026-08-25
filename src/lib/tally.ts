/**
 * Vyhodnoceni preferencniho hlasovani - Upravene STV s rozsirovanim hlasu
 * (varianta "shora", popsana v podklady/Jednaci rad...md, bod 2.3).
 *
 * Tento modul je port referencni implementace z odkazu v jednacim radu:
 * https://badit.cz/TEST/kruhstv/ (soubor interactive.js, funkce
 * simulateSTV s mode="top"). Overeno proti stejnym vstupum: 5 kandidatek
 * A-E, 5 listku, kvota 70 %, 3 mandaty -> zvoleni v poradi D, A, B, 9 kroku.
 * Zamerne beze zmeny logiky oproti referenci, aby vysledek byl overitelny
 * na referencnim nastroji.
 *
 * Neobsahuje zadnou zavislost na node:crypto ani na NocoDB - je to cista
 * funkce spustitelna v prohlizeci, aby cely vypocet (vcetne kroku k
 * auditu) probihal na klientovi stejne jako na referencnim nastroji.
 *
 * Los pri shode (bod 2.2.1, 2.3.2d.iii jednaciho radu) musi byt skutecna
 * nahodna udalost hozena jednou, ne prepocitavana pri kazdem zobrazeni.
 * Proto se misto Math.random() pouziva seedovany PRNG (mulberry32):
 * skutecne nahodny seed se vygeneruje jednou na serveru (viz
 * getOrCreateTieBreakSeed v src/lib/nocodb.ts) a ulozi se do NocoDB; tento
 * modul z neho pak deterministicky odvodi vsechny nahodne volby behem
 * scitani. Vypocet tak zustava spustitelny na klientovi a zaroven da vzdy
 * stejny vysledek pro stejny seed.
 *
 * Princip:
 *  - Kazdy listek ma "efektivni vahu" (effWeight = pocet volicu x vaha
 *    hlasu). V kazdem kole rozsireni se hlasy na listku posunou o jednu
 *    pozici k dalsi preferenci a na vrcholu (nejvyssi zbyvajici preference)
 *    pribude novy plny hlas o velikosti effWeight.
 *  - Jakmile kandidatka dosahne prahu (kvoty), je zvolena; prebytek nad
 *    prahem se z dotcenych listku proporcne vrati na prvni zbyvajici
 *    preferenci, ktera jeste nema plnou (effWeight) aktivni hodnotu.
 *  - Pokud rozsirovani dosahne pevneho bodu (nic se dal nemeni) drive, nez
 *    je zvoleno pozadovane mnozstvi kandidatek, a zbyva presne tolik
 *    kandidatek, kolik jeste chybi mandatu, doplni se vsechny zbyvajici
 *    (serazene sestupne podle aktualni podpory).
 *  - Jinak (shoda hlasu, nikdo nema jak se odlisit) se z listku odebere
 *    kandidatka nejvic "na dne" (na nejvic listcich uplne posledni mezi
 *    zbyvajicimi) a vypocet se od tohoto bodu spusti znovu (drive zvolene
 *    zustavaji zvolene).
 */

const EPS = 1e-9;

/** Deterministicky PRNG (mulberry32) - stejny seed vzdy da stejnou posloupnost. */
function createSeededRandom(seed: string): () => number {
    let state = 0;
    for (let i = 0; i < seed.length; i += 1) {
        state = (Math.imul(31, state) + seed.charCodeAt(i)) | 0;
    }
    return function random() {
        state |= 0;
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export type Ballot = {
    /** Poradi kandidatek od nejvic preferovane. */
    order: string[];
    /** Vaha hlasu (1 pro clenku/clena, 1/3 pro priznivectvo). */
    voteWeight: number;
};

export type CandidateTotal = { candidate: string; support: number };

export type ElectedEvent = {
    candidate: string;
    support: number;
    tie: boolean;
    tieCandidates: string[];
};

export type StepLog = {
    tag: string;
    title: string;
    note: string;
    totals: CandidateTotal[];
};

export type PhaseResult = {
    /** Zvolene kandidatky v poradi, ve kterem dosahly kvoty. */
    elected: string[];
    steps: StepLog[];
};

export type TallyResult = {
    totalWeight: number;
    quota: number;
    mandates: PhaseResult;
    substitutes: PhaseResult | null;
};

type BallotState = {
    effWeight: number;
    order: string[];
    active: Record<string, number>;
};

function remainingOrder(ballot: BallotState, removedSet: Set<string>) {
    return ballot.order.filter((candidate) => !removedSet.has(candidate));
}

function computeTotals(candidates: string[], ballots: BallotState[], removedSet: Set<string>) {
    const totals: Record<string, number> = {};
    candidates.forEach((candidate) => {
        if (!removedSet.has(candidate)) totals[candidate] = 0;
    });
    ballots.forEach((ballot) => {
        Object.keys(ballot.active).forEach((candidate) => {
            if (totals[candidate] !== undefined) totals[candidate] += ballot.active[candidate];
        });
    });
    return totals;
}

function totalsToSortedList(totals: Record<string, number>): CandidateTotal[] {
    return Object.entries(totals)
        .map(([candidate, support]) => ({ candidate, support }))
        .sort((a, b) => b.support - a.support);
}

/**
 * Simuluje jedno kolo voleb (bud hlavni mandaty, nebo nahradnictvi) shora:
 * kandidatky se voli, jakmile dosahnou prahu, dokud neni zvoleno
 * targetCount kandidatek. `candidates` a kazdy `ballot.order` uz musi
 * obsahovat jen kandidatky, ktere v teto fazi jeste pripadaji v uvahu.
 */
function simulateTop(
    candidates: string[],
    ballotsInput: Ballot[],
    thresholdAbs: number,
    targetCount: number,
    random: () => number,
): PhaseResult {
    const ballots: BallotState[] = ballotsInput.map((ballot) => ({
        effWeight: ballot.voteWeight,
        order: [...ballot.order],
        active: {},
    }));

    const removed: string[] = [];
    const removedSet = new Set<string>();
    const steps: StepLog[] = [];

    function pushStep(tag: string, title: string, note: string) {
        steps.push({ tag, title, note, totals: totalsToSortedList(computeTotals(candidates, ballots, removedSet)) });
    }

    function performTieBreakRemoval(activeCands: string[]) {
        const lastTally: Record<string, number> = {};
        activeCands.forEach((candidate) => (lastTally[candidate] = 0));
        ballots.forEach((ballot) => {
            const order = remainingOrder(ballot, removedSet);
            if (order.length) lastTally[order[order.length - 1]] += ballot.effWeight;
        });

        const maxTally = Math.max(...activeCands.map((candidate) => lastTally[candidate]));
        const tiedVictims = activeCands.filter((candidate) => Math.abs(lastTally[candidate] - maxTally) <= EPS);
        const victim = tiedVictims[Math.floor(random() * tiedVictims.length)];
        const drawNote =
            tiedVictims.length > 1
                ? ` Kandidátky ${tiedVictims.join(", ")} měly na dně lístků shodně ${maxTally.toFixed(3)} vážených hlasů, proto se mezi nimi losovalo.`
                : "";

        pushStep(
            "odebrání kandidátky (shoda hlasů)",
            `Krok ${steps.length + 1} - odebrání kandidátky ${victim} z lístků`,
            `Všechny zbývající kandidátky mají v tomto kroku stejný počet hlasů, nelze tedy mezi nimi jednoznačně rozhodnout. Kandidátka ${victim} je na nejvíce lístcích (${lastTally[victim].toFixed(3)} vážených hlasů) úplně dole mezi zbývajícími kandidátkami, proto se z lístků odebírá.${drawNote}`,
        );

        removedSet.add(victim);
        ballots.forEach((ballot) => {
            ballot.active = {};
        });

        pushStep(
            "stav po odebrání",
            `Krok ${steps.length + 1} - stav po odebrání kandidátky ${victim}`,
            `Kandidátka ${victim} je odebrána z lístků. Dříve zvolené kandidátky zůstávají zvolené. Výpočet se od tohoto místa spouští znovu - každý lístek opět dává 1 hlas své nejvýše postavené (dosud neodebrané) kandidátce.`,
        );
    }

    let freshStart = true;
    let safety = 0;

    while (removed.length < targetCount && safety < 2000) {
        safety += 1;

        const newActiveList = ballots.map((ballot) => {
            const order = remainingOrder(ballot, removedSet);
            const next: Record<string, number> = {};
            for (let k = order.length - 1; k >= 1; k -= 1) {
                next[order[k]] = ballot.active[order[k - 1]] || 0;
            }
            if (order.length > 0) next[order[0]] = ballot.effWeight;
            return next;
        });

        let anyChange = false;
        ballots.forEach((ballot, index) => {
            remainingOrder(ballot, removedSet).forEach((candidate) => {
                const oldValue = ballot.active[candidate] || 0;
                const newValue = newActiveList[index][candidate] || 0;
                if (Math.abs(oldValue - newValue) > EPS) anyChange = true;
            });
        });

        if (!anyChange) {
            const activeCands = candidates.filter((candidate) => !removedSet.has(candidate));
            const remainingSeats = targetCount - removed.length;

            if (activeCands.length <= remainingSeats) {
                const totals = computeTotals(candidates, ballots, removedSet);
                const order = [...activeCands].sort((a, b) => {
                    if (Math.abs(totals[b] - totals[a]) > EPS) return totals[b] - totals[a];
                    return candidates.indexOf(a) - candidates.indexOf(b);
                });
                order.forEach((candidate) => {
                    if (removed.length >= targetCount) return;
                    removed.push(candidate);
                    removedSet.add(candidate);
                });
                pushStep(
                    "doplnění bez prahu",
                    `Krok ${steps.length + 1} - doplnění pořadí`,
                    "Další rozšiřování už nic nemění a zbývá přesně tolik kandidátek, kolik je ještě potřeba zvolit. Doplňují se všichni zbývající.",
                );
                break;
            }

            performTieBreakRemoval(activeCands);
            continue;
        }

        ballots.forEach((ballot, index) => {
            ballot.active = newActiveList[index];
        });

        const roundNote = freshStart
            ? "Každý lístek dává 1 hlas své nejvýše postavené (dosud neodebrané) kandidátce."
            : "Nikdo (zatím) nedosáhl kvóty. Hlasy na lístcích se posunuly o 1 pozici a na vrcholu přibyl nový hlas.";
        freshStart = false;
        pushStep("kolo rozšíření", `Krok ${steps.length + 1} - rozšíření hlasů`, roundNote);

        const allSaturated = ballots.every((ballot) => {
            const order = remainingOrder(ballot, removedSet);
            return order.every((candidate) => Math.abs((ballot.active[candidate] || 0) - ballot.effWeight) <= EPS);
        });

        if (allSaturated) {
            const activeCandsNow = candidates.filter((candidate) => !removedSet.has(candidate));
            const remainingSeatsNow = targetCount - removed.length;
            if (activeCandsNow.length <= remainingSeatsNow) {
                const totals = computeTotals(candidates, ballots, removedSet);
                const order = [...activeCandsNow].sort((a, b) => {
                    if (Math.abs(totals[b] - totals[a]) > EPS) return totals[b] - totals[a];
                    return candidates.indexOf(a) - candidates.indexOf(b);
                });
                order.forEach((candidate) => {
                    if (removed.length >= targetCount) return;
                    removed.push(candidate);
                    removedSet.add(candidate);
                });
                pushStep(
                    "doplnění bez prahu",
                    `Krok ${steps.length + 1} - doplnění pořadí`,
                    "Hlasy na lístcích dosáhly maxima a zbývá přesně tolik kandidátek, kolik je ještě potřeba zvolit, i když mají stejný počet hlasů. Doplňují se všichni zbývající.",
                );
                break;
            }

            performTieBreakRemoval(activeCandsNow);
            continue;
        }

        while (removed.length < targetCount) {
            const totals = computeTotals(candidates, ballots, removedSet);
            const crossing = Object.entries(totals).filter(([, value]) => value >= thresholdAbs - EPS);
            if (crossing.length === 0) break;

            const maxCrossing = Math.max(...crossing.map(([, value]) => value));
            const tiedTop = crossing.filter(([, value]) => Math.abs(value - maxCrossing) <= EPS);
            const [chosen, chosenTotal] = tiedTop[Math.floor(random() * tiedTop.length)];
            const surplus = chosenTotal - thresholdAbs;
            const orderBeforeByBallot = ballots.map((ballot) => remainingOrder(ballot, removedSet));

            removed.push(chosen);

            const tieNote =
                tiedTop.length > 1
                    ? ` (shoda s kandidátkami ${tiedTop.map(([candidate]) => candidate).join(", ")} na ${chosenTotal.toFixed(3)} hlasu - vybráno losem)`
                    : crossing.length > 1
                        ? " (současně s dalšími kandidátkami, ale s nejvyšším počtem hlasů)"
                        : "";
            pushStep(
                "kandidátka zvolena",
                `Krok ${steps.length + 1} - zvolení kandidátky ${chosen}`,
                `Kandidátka ${chosen} dosáhla ${chosenTotal.toFixed(3)} hlasu${tieNote}. Je zvolena, přebytek ${surplus.toFixed(3)} hlasu se vrací proporčně zpět na dotčené lístky.`,
            );

            removedSet.add(chosen);
            ballots.forEach((ballot, index) => {
                const value = ballot.active[chosen] || 0;
                delete ballot.active[chosen];
                if (value > EPS && chosenTotal > EPS && surplus > EPS) {
                    const refund = surplus * (value / chosenTotal);
                    if (refund > EPS) {
                        const orderAfter = orderBeforeByBallot[index].filter((candidate) => candidate !== chosen);
                        let target: string | null = null;
                        for (const candidate of orderAfter) {
                            if ((ballot.active[candidate] || 0) < ballot.effWeight - EPS) {
                                target = candidate;
                                break;
                            }
                        }
                        if (target) ballot.active[target] = (ballot.active[target] || 0) + refund;
                    }
                }
            });

            pushStep(
                "stav po odebrání",
                `Krok ${steps.length + 1} - stav po odebrání kandidátky ${chosen}`,
                `Kandidátka ${chosen} je odebrána z lístků a přebytek ${surplus.toFixed(3)} hlasu byl proporčně vrácen zpět na dotčené lístky (na první zbývající nenasycenou preferenci).`,
            );

            if (removed.length >= targetCount) break;
        }
    }

    return { elected: removed, steps };
}

export function computeTally({
    candidates,
    ballots,
    seats,
    quotaPercent,
    allowsSubstitutes,
    seed,
}: {
    candidates: string[];
    ballots: Ballot[];
    seats: number;
    quotaPercent: number;
    allowsSubstitutes: boolean;
    /** Jednou vygenerovaný los-seed pro tuto volbu (getOrCreateTieBreakSeed). */
    seed: string;
}): TallyResult {
    const totalWeight = ballots.reduce((sum, ballot) => sum + ballot.voteWeight, 0);
    const quota = (quotaPercent / 100) * totalWeight;
    const random = createSeededRandom(seed);

    const mandates = simulateTop(candidates, ballots, quota, Math.min(seats, candidates.length), random);

    let substitutes: PhaseResult | null = null;
    if (allowsSubstitutes) {
        const electedSet = new Set(mandates.elected);
        const remainingCandidates = candidates.filter((candidate) => !electedSet.has(candidate));
        const remainingBallots = ballots.map((ballot) => ({
            ...ballot,
            order: ballot.order.filter((candidate) => !electedSet.has(candidate)),
        }));
        substitutes = simulateTop(remainingCandidates, remainingBallots, quota, remainingCandidates.length, random);
    }

    return { totalWeight, quota, mandates, substitutes };
}
