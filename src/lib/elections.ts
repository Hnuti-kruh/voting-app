export type Candidate = {
    name: string;
    profileUrl: string;
};

export type Election = {
    id: string;
    title: string;
    shortTitle: string;
    body: string;
    description: string;
    schedule: string;
    discussionUrl: string;
    candidates: Candidate[];
    /** Počet obsazovaných mandátů podle zadání jednání za účelem volby. */
    seats: number;
    /** Zda se po obsazení mandátů počítá i pořadí náhradnic/náhradníků (bod 1.2.2a.ii jednacího řádu). */
    allowsSubstitutes: boolean;
};

export const ELECTIONS: Election[] = [
    {
        id: "predsednictvo",
        title: "Předsednictvo hnutí",
        shortTitle: "Předsednictvo hnutí",
        body: "Mandát 2026-2028",
        description: "Volba předsednictva hnutí pro mandát 2026-2028.",
        schedule: "Rozprava 24.-27. 8. 2026, hlasování 27. 8. 15:00-29. 8. 15:00.",
        discussionUrl: "https://projects.hnutikruh.cz/issues/35",
        candidates: [
            { name: "Marta Martinová", profileUrl: "https://projects.hnutikruh.cz/issues/13" },
            { name: "Zuzana Janková", profileUrl: "https://projects.hnutikruh.cz/issues/15" },
            { name: "Lucie Spáčilová", profileUrl: "https://projects.hnutikruh.cz/issues/17" },
            { name: "Veronika Holcnerová", profileUrl: "https://projects.hnutikruh.cz/issues/25" },
        ],
        seats: 4,
        allowsSubstitutes: true,
    },
    {
        id: "dohled",
        title: "Výbor pro dohled a transparentnost",
        shortTitle: "Výbor pro dohled a transparentnost",
        body: "Mandát 2026-2028",
        description: "Volba Výboru pro dohled a transparentnost pro mandát 2026-2028.",
        schedule: "Rozprava 24.-27. 8. 2026, hlasování 27. 8. 15:00-29. 8. 15:00.",
        discussionUrl: "https://projects.hnutikruh.cz/issues/36",
        candidates: [
            { name: "Michaela Nedory", profileUrl: "https://projects.hnutikruh.cz/issues/18" },
            { name: "Pavla Krausová", profileUrl: "https://projects.hnutikruh.cz/issues/21" },
            { name: "Alena Jacíková", profileUrl: "https://projects.hnutikruh.cz/issues/30" },
            { name: "Karolína Válová", profileUrl: "https://projects.hnutikruh.cz/issues/31" },
            { name: "Klára Kadár", profileUrl: "https://projects.hnutikruh.cz/issues/32" },
        ],
        seats: 4,
        allowsSubstitutes: true,
    },
    {
        id: "rozhodci-rizeni",
        title: "Výbor pro rozhodčí řízení",
        shortTitle: "Výbor pro rozhodčí řízení",
        body: "Mandát 2026-2028",
        description: "Volba Výboru pro rozhodčí řízení pro mandát 2026-2028.",
        schedule: "Rozprava 24.-27. 8. 2026, hlasování 27. 8. 15:00-29. 8. 15:00.",
        discussionUrl: "https://projects.hnutikruh.cz/issues/37",
        candidates: [
            { name: "Kateřina Fumferová", profileUrl: "https://projects.hnutikruh.cz/issues/22" },
            { name: "Eva Nováková", profileUrl: "https://projects.hnutikruh.cz/issues/24" },
            { name: "Jana Somerville", profileUrl: "https://projects.hnutikruh.cz/issues/27" },
            { name: "Eva Kuchtová", profileUrl: "https://projects.hnutikruh.cz/issues/28" },
        ],
        seats: 4,
        allowsSubstitutes: true,
    },
];

export function findElection(electionId: string) {
    return ELECTIONS.find((election) => election.id === electionId);
}