import { randomBytes } from "node:crypto";

export type ElectionStatus = "preview" | "open" | "closed";

/** Členka/člen má plnou hodnotu hlasu, příznivectvo třetinovou (bod 2.1.5 jednacího řádu). */
export type VoterType = "member" | "supporter";

export function voterWeight(voterType: VoterType) {
    return voterType === "member" ? 1 : 1 / 3;
}

/**
 * Serializuje volani se stejnym klicem, aby se predeslo souběhu při
 * operacich typu čti-pak-zapiš bez DB transakce (odevzdání hlasu, vznik
 * losovacího seedu) - dvě téměř současná volání by jinak mohla obě
 * vytvořit vlastní záznam/hodnotu. Funguje jen v rámci jednoho běžícího
 * procesu Node - při horizontálním škálování na víc instancí by bylo
 * potřeba řešení na úrovni NocoDB (např. unikátní omezení).
 */
const processLocks = new Map<string, Promise<unknown>>();

function withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = processLocks.get(key) ?? Promise.resolve();
    const result = previous.then(task, task);
    processLocks.set(key, result.catch(() => undefined));
    return result;
}

type NocoDbRecord = {
    Id: number;
};

type NocoDbListResponse<T> = {
    list?: T[];
};

type NocoDbConfig = {
    url: string;
    token: string;
    ballotsTableId?: string;
    votersTableId?: string;
    electionStatesTableId?: string;
};

type VoterRecord = NocoDbRecord & {
    full_name: string;
    username: string;
    password_hash: string;
    is_active: boolean;
    voter_type: VoterType;
};

type ElectionStateRecord = NocoDbRecord & {
    election_key: string;
    status: ElectionStatus;
    tie_break_seed?: string;
};

type BallotRecord = NocoDbRecord & {
    election_key: string;
    voter_key: string;
    ranking_json: string;
    is_current: unknown;
};

export type Voter = {
    id: number;
    fullName: string;
    username: string;
    isActive: boolean;
    voterType: VoterType;
};

export class NocoDbError extends Error { }

function getConfig(): NocoDbConfig {
    const url = process.env.NOCODB_URL?.replace(/\/$/, "");
    const token = process.env.NOCODB_API_TOKEN;

    if (!url || !token) {
        throw new NocoDbError("NocoDB není nakonfigurované.");
    }

    return {
        url,
        token,
        ballotsTableId: process.env.NOCODB_BALLOTS_TABLE_ID,
        votersTableId: process.env.NOCODB_VOTERS_TABLE_ID,
        electionStatesTableId: process.env.NOCODB_ELECTION_STATES_TABLE_ID,
    };
}

function tableId(config: NocoDbConfig, name: "ballotsTableId" | "votersTableId" | "electionStatesTableId") {
    const id = config[name];
    if (!id) throw new NocoDbError("Chybí ID tabulky NocoDB.");
    return id;
}

async function nocoFetch(config: NocoDbConfig, path: string, init: RequestInit = {}) {
    const response = await fetch(`${config.url}${path}`, {
        ...init,
        headers: {
            "Content-Type": "application/json",
            "xc-token": config.token,
            ...init.headers,
        },
        cache: "no-store",
    });

    if (!response.ok) {
        const body = await response.text().catch(() => "");
        console.error(`NocoDB ${init.method ?? "GET"} ${path} -> ${response.status}: ${body}`);
        const detail = body.slice(0, 300);
        throw new NocoDbError(
            detail ? `NocoDB odmítlo požadavek (${response.status}): ${detail}` : `NocoDB odmítlo požadavek (${response.status}).`,
        );
    }

    return response;
}

/**
 * NocoDB systemove primarni klic se napric instalacemi lisi ve velikosti
 * pismen (videno: "Id", "id", "ID"). Cteme vsechny varianty a normalizujeme
 * na "Id", aby zbytek kodu mohl spolehat na jednotny tvar.
 */
function extractId(record: Record<string, unknown>): number | undefined {
    for (const key of ["Id", "id", "ID"]) {
        const value = record[key];
        if (typeof value === "number") return value;
    }
    return undefined;
}

/**
 * NocoDB checkbox sloupce se v odpovedi API muzou objevit jako boolean,
 * 1/0 nebo "true"/"false" podle verze a typu sloupce. Filtrovani "is_current"
 * proto delame az po stazeni dat (viz getCurrentBallotsForVoter apod.),
 * ne pres where= filtr, ktery by u nekompatibilni reprezentace vratil
 * prazdny vysledek bez chyby.
 */
function isTruthy(value: unknown): boolean {
    return value === true || value === 1 || value === "true" || value === "1";
}

async function listRecords<T extends Record<string, unknown>>(
    config: NocoDbConfig,
    table: string,
    params = new URLSearchParams(),
) {
    const response = await nocoFetch(
        config,
        `/api/v2/tables/${table}/records?${params.toString()}`,
    );
    const payload = (await response.json()) as NocoDbListResponse<Record<string, unknown>>;
    return (payload.list ?? []).map((record) => ({ ...record, Id: extractId(record) })) as (T & { Id: number })[];
}

function mapVoter(voter: VoterRecord): Voter {
    return {
        id: voter.Id,
        fullName: voter.full_name,
        username: voter.username,
        isActive: voter.is_active,
        voterType: voter.voter_type,
    };
}

export async function getVoterByUsername(username: string) {
    const config = getConfig();
    const params = new URLSearchParams({
        where: `(username,eq,${username})`,
        limit: "1",
    });
    const voters = await listRecords<VoterRecord>(config, tableId(config, "votersTableId"), params);
    return voters[0];
}

export async function listVoters() {
    const config = getConfig();
    const voters = await listRecords<VoterRecord>(
        config,
        tableId(config, "votersTableId"),
        new URLSearchParams({ limit: "1000", sort: "full_name" }),
    );
    return voters.map(mapVoter);
}

export async function createVoter({
    fullName,
    username,
    passwordHash,
    voterType,
}: {
    fullName: string;
    username: string;
    passwordHash: string;
    voterType: VoterType;
}) {
    const config = getConfig();
    const response = await nocoFetch(config, `/api/v2/tables/${tableId(config, "votersTableId")}/records`, {
        method: "POST",
        body: JSON.stringify({
            full_name: fullName,
            username,
            password_hash: passwordHash,
            is_active: true,
            voter_type: voterType,
        }),
    });
    // NocoDB POST /records odpovídá jen { Id: ... }, ne celým vloženým sloupcem
    // (na rozdíl od GET). Záznam proto sestavíme z dat, která jsme sami odeslali.
    const created = (await response.json()) as Record<string, unknown>;
    const id = extractId(created);
    if (id === undefined) {
        throw new NocoDbError("NocoDB nevrátilo Id nově vytvořeného voliče.");
    }
    return {
        id,
        fullName,
        username,
        isActive: true,
        voterType,
    };
}

export async function resetVoterPassword(voterId: number, passwordHash: string) {
    const config = getConfig();
    await nocoFetch(config, `/api/v2/tables/${tableId(config, "votersTableId")}/records`, {
        method: "PATCH",
        body: JSON.stringify({ Id: voterId, id: voterId, password_hash: passwordHash }),
    });
}

export async function setVoterActive(voterId: number, isActive: boolean) {
    const config = getConfig();
    await nocoFetch(config, `/api/v2/tables/${tableId(config, "votersTableId")}/records`, {
        method: "PATCH",
        body: JSON.stringify({ Id: voterId, id: voterId, is_active: isActive }),
    });
}

export async function getElectionStatuses() {
    const config = getConfig();
    const records = await listRecords<ElectionStateRecord>(
        config,
        tableId(config, "electionStatesTableId"),
        new URLSearchParams({ limit: "100" }),
    );

    return Object.fromEntries(records.map((record) => [record.election_key, record.status]));
}

export async function setElectionStatus(electionId: string, status: ElectionStatus) {
    const config = getConfig();
    const table = tableId(config, "electionStatesTableId");
    const records = await listRecords<ElectionStateRecord>(
        config,
        table,
        new URLSearchParams({ where: `(election_key,eq,${electionId})`, limit: "1" }),
    );

    if (records[0]) {
        await nocoFetch(config, `/api/v2/tables/${table}/records`, {
            method: "PATCH",
            body: JSON.stringify({ Id: records[0].Id, id: records[0].Id, status }),
        });
        return;
    }

    await nocoFetch(config, `/api/v2/tables/${table}/records`, {
        method: "POST",
        body: JSON.stringify({ election_key: electionId, status }),
    });
}

/**
 * Los pri shode hlasu (bod 2.2.1 a 2.3.2d.iii jednaciho radu) musi byt
 * skutecna nahodna udalost, hozena jednou, ne prepocitavana pri kazdem
 * zobrazeni vysledku. Tato funkce najde nebo poprve vygeneruje kryptograficky
 * nahodny seed pro danou volbu a ulozi ho do NocoDB - vypocet samotny
 * (src/lib/tally.ts) pak z tohoto jednou hozeneho seedu deterministicky
 * odvozuje vsechny nahodne volby behem sceovani, takze zustava spustitelny
 * na klientovi a zaroven da vzdy stejny vysledek.
 */
export async function getOrCreateTieBreakSeed(electionId: string): Promise<string> {
    const config = getConfig();
    const table = tableId(config, "electionStatesTableId");

    return withLock(`tie-seed:${electionId}`, async () => {
        const records = await listRecords<ElectionStateRecord>(
            config,
            table,
            new URLSearchParams({ where: `(election_key,eq,${electionId})`, limit: "1" }),
        );
        const record = records[0];
        if (record?.tie_break_seed) {
            return record.tie_break_seed;
        }

        const seed = randomBytes(16).toString("hex");

        if (record) {
            await nocoFetch(config, `/api/v2/tables/${table}/records`, {
                method: "PATCH",
                body: JSON.stringify({ Id: record.Id, id: record.Id, tie_break_seed: seed }),
            });
        } else {
            await nocoFetch(config, `/api/v2/tables/${table}/records`, {
                method: "POST",
                body: JSON.stringify({ election_key: electionId, status: "closed", tie_break_seed: seed }),
            });
        }

        return seed;
    });
}

export async function getCurrentBallotsForVoter(username: string) {
    const config = getConfig();
    const records = await listRecords<BallotRecord>(
        config,
        tableId(config, "ballotsTableId"),
        new URLSearchParams({
            where: `(voter_key,eq,${username})`,
            limit: "100",
        }),
    );

    return Object.fromEntries(
        records.filter((record) => isTruthy(record.is_current)).flatMap((record) => {
            try {
                const ranking = JSON.parse(record.ranking_json) as unknown;
                return Array.isArray(ranking) && ranking.every((candidate) => typeof candidate === "string")
                    ? [[record.election_key, ranking]]
                    : [];
            } catch {
                return [];
            }
        }),
    ) as Record<string, string[]>;
}

export async function getAllCurrentBallotsForElection(electionId: string) {
    const config = getConfig();
    const records = await listRecords<BallotRecord>(
        config,
        tableId(config, "ballotsTableId"),
        new URLSearchParams({
            where: `(election_key,eq,${electionId})`,
            limit: "1000",
        }),
    );

    return records.filter((record) => isTruthy(record.is_current)).flatMap((record) => {
        try {
            const ranking = JSON.parse(record.ranking_json) as unknown;
            return Array.isArray(ranking) && ranking.every((candidate) => typeof candidate === "string")
                ? [{ username: record.voter_key, ranking: ranking as string[] }]
                : [];
        } catch {
            return [];
        }
    });
}

async function findCurrentBallots(config: NocoDbConfig, ballotKey: string) {
    const records = await listRecords<NocoDbRecord & { revision?: number; is_current: unknown }>(
        config,
        tableId(config, "ballotsTableId"),
        new URLSearchParams({
            where: `(ballot_key,eq,${ballotKey})`,
            limit: "25",
        }),
    );
    return records.filter((record) => isTruthy(record.is_current));
}

export async function saveBallot({
    electionId,
    username,
    ranking,
}: {
    electionId: string;
    username: string;
    ranking: string[];
}) {
    const config = getConfig();
    const table = tableId(config, "ballotsTableId");
    const ballotKey = `${electionId}:${username}`;

    return withLock(`ballot:${ballotKey}`, async () => {
        const currentBallots = await findCurrentBallots(config, ballotKey);

        await Promise.all(
            currentBallots.map((ballot) =>
                nocoFetch(config, `/api/v2/tables/${table}/records`, {
                    method: "PATCH",
                    body: JSON.stringify({ Id: ballot.Id, id: ballot.Id, is_current: false }),
                }),
            ),
        );

        const revision = Math.max(0, ...currentBallots.map((ballot) => ballot.revision ?? 0)) + 1;

        await nocoFetch(config, `/api/v2/tables/${table}/records`, {
            method: "POST",
            body: JSON.stringify({
                ballot_key: ballotKey,
                election_key: electionId,
                voter_key: username,
                ranking_json: JSON.stringify(ranking),
                submitted_at: new Date().toISOString(),
                revision,
                is_current: true,
            }),
        });
    });
}
