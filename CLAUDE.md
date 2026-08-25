@AGENTS.md

# Hlasování Hnutí Kruh

Minimalistická volební aplikace pro tři interní volby Hnutí Kruh. Projekt je Next.js 16.3.2 s App Routerem, TypeScriptem, Tailwind CSS 4 a vlastními styly v `src/app/globals.css`.

## Rychlý start

```powershell
npm run dev
npm run lint
npm run build
```

Před spuštěním doplň lokální `.env` nebo `.env.local` podle `.env.example`. Nikdy nevypisuj, necommituj ani neposílej žádné hodnoty z `.env`.

## Architektura

- `src/lib/elections.ts`: pevně definované volby, kandidátky a odkazy na rozpravy/Redmine. Kandidátky nejsou zdrojem z NocoDB.
- `src/app/page.tsx`: klientské rozhraní pro náhled, přihlášení voliče, odevzdání hlasu a administraci.
- `src/lib/auth.ts`: hashování hesel `scrypt`, generování hesel, normalizace loginu a podepisování relace HMAC-SHA256.
- `src/lib/session.ts`: čtení relace z `HttpOnly` cookie `kruh_session`.
- `src/lib/nocodb.ts`: jediná vrstva, která komunikuje s NocoDB.
- `src/app/api/`: serverové hranice pro login, logout, stav relace, správu voličů, stav voleb a odevzdání hlasu.
- `docs/nocodb-schema.md`: autoritativní popis tří vyžadovaných NocoDB tabulek.

## NocoDB kontrakt

Používají se tři tabulky a jejich ID musí být v prostředí:

1. `Voliči` (`NOCODB_VOTERS_TABLE_ID`): `full_name`, `username`, `password_hash`, `is_active`, `voter_type`.
	- `username` má jedinečný index.
	- `password_hash` obsahuje pouze řetězec `scrypt$<salt>$<hash>`; nikdy nezaváděj čitelné heslo.
	- `voter_type` je `member` (členka/člen) nebo `supporter` (příznivectvo); určuje váhu hlasu (1 vs. 1/3) při výpočtu výsledků v `src/lib/tally.ts`. Nastavuje se povinně při založení voliče a admin API ho vyžaduje.
2. `Stavy voleb` (`NOCODB_ELECTION_STATES_TABLE_ID`): `election_key`, `status`.
	- `election_key` má jedinečný index.
	- povolené stavy jsou přesně `preview`, `open`, `closed`; chybějící záznam znamená `preview`.
3. `Hlasovací lístky` (`NOCODB_BALLOTS_TABLE_ID`): `ballot_key`, `election_key`, `voter_key`, `ranking_json`, `submitted_at`, `revision`, `is_current`.
	- `ballot_key` má jen běžný index, **nikdy jedinečný**: jeden hlas má historii revizí.
	- aktivní lístek má `is_current = true`; starší revize zůstávají uložené s hodnotou `false`.
	- `voter_key` je `username` voličky/voliče (ne interní číselné NocoDB Id, ne heslo).

Systémový primární klíč (`Id`) se v odpovědích NocoDB může jmenovat `Id`, `id` nebo `ID` podle instalace. `src/lib/nocodb.ts` to řeší přes `extractId()` (čtení) a odesíláním obou běžných tvarů (zápis) — při ladění "Column alias ... not found" chyb zkontroluj přesný název sloupce přímo v NocoDB.

Při změně názvů sloupců současně aktualizuj `src/lib/nocodb.ts` a tuto dokumentaci.

## Bezpečnostní invariants

- `NOCODB_API_TOKEN`, `ADMIN_PASSWORD` a `SESSION_SECRET` jsou pouze serverové. Nikdy nepoužívej prefix `NEXT_PUBLIC_` pro tajemství.
- `SESSION_SECRET` musí mít alespoň 32 znaků. Relace je podepsaná `HttpOnly`, `SameSite=Strict` cookie a trvá 12 hodin.
- Hesla voličů vytvářej jen přes `generatePassword()` a ukládej přes `createPasswordHash()`.
- Po vytvoření nebo resetu hesla API vrátí čitelné heslo právě jednou. Seznam voličů ho nikdy nesmí vracet.
- Volební hlas se v `/api/votes` musí vždy odvozovat z `session.username`. Klient nesmí posílat ani určovat identitu voliče.
- Klientské vypnutí tlačítka není bezpečnostní kontrola. API hlasu musí vždy ověřit roli `voter`, platný žebříček a stav `open` z NocoDB.
- Relace vydrží až 12 hodin, takže deaktivace voliče (`is_active = false`, spravováno přes `/api/admin/voters/[voterId]/set-active`) sama o sobě neukončí existující relaci. `/api/votes` proto při každém odevzdání znovu ověří `is_active` v NocoDB, ne jen při přihlášení. Výpočet výsledků (`/api/results/[electionId]`) hlasy od deaktivovaných voličů vynechává.
- `saveBallot()` v `src/lib/nocodb.ts` je obalená zámkem v paměti procesu (`withBallotLock`, klíč `election:username`), aby dvě téměř současná odevzdání hlasu nevytvořila dva `is_current = true` záznamy. Funguje jen v rámci jednoho běžícího procesu Node - při horizontálním škálování by bylo potřeba řešení na úrovni NocoDB.
- Administrátorské API vyžaduje roli `admin`. Při přidání administrátorské akce přidej tuto serverovou kontrolu.

## Chování voleb

- Před otevřením (`preview`) jsou kandidátky a rozprava veřejně viditelné, hlas se neodevzdává.
- V `open` může přihlášený volič seřadit kandidátky, odevzdat a přepisovat vlastní hlas.
- V `closed` se hlas ani pořadí neupravuje; přihlášená osoba stále vidí svůj aktuální odevzdaný žebříček.
- Po načtení stránky se neodevzdané kandidátky náhodně promíchají. Hlas načtený z NocoDB se nikdy nepřepisuje náhodným pořadím.

## Výpočet výsledků a rotace mandátů

- Výpočet je čistá funkce v `src/lib/tally.ts` (žádný `node:crypto`, žádné volání NocoDB) a **běží v prohlížeči, ne na serveru**. `GET /api/results/[electionId]` (dostupné až po uzavření volby) dodá jen anonymizovaná vstupní data (pořadí + váha hlasu na lístek, bez jména/loginu) a kvórové počty; samotný výpočet i krokovou auditní stopu spočítá klient v `src/app/page.tsx`.
- Algoritmus je port referenční implementace z `interactive.js` na https://badit.cz/TEST/kruhstv/ (na kterou odkazuje `podklady/Jednací řád...md`), konkrétně varianta `mode: "top"` = "Upravené STV s rozšiřováním hlasu" popsaná v pravidlech. Ověřeno proti výstupu reference na třech scénářích (jasná většina, cyklická shoda, vážený hlas příznivectva) - viz komentář v hlavičce `tally.ts`. Než algoritmus měníš, znovu to tam ověř.
- Kvóta je 80 % z celkové váhy odevzdaných hlasů (bod 2.2.3 jednacího řádu), počítaná uvnitř `computeTally()`. Kandidátka se volí, jakmile ji dosáhne; přebytek se proporčně vrací na dotčené lístky (surplus transfer). Pokud rozšiřování hlasů uvízne dřív, než je obsazeno `election.seats` mandátů, algoritmus buď doplní zbylé kandidátky podle aktuální podpory (pokud jich zbývá přesně tolik, kolik je ještě potřeba), nebo odebere z lístků kandidátku nejvíc "na dně" a pokračuje znovu - viz JSDoc u `simulateTop()`.
- Kvórum (min. 50% účast členstva) je samostatná podmínka platnosti volby, počítaná na serveru z proměnné `TOTAL_MEMBER_COUNT` v `.env` (aktuální celkový počet členek/členů), ne z počtu záznamů v tabulce `Voliči` — ta obsahuje jen osoby s hlasovacím účtem, ne celé členstvo. Když kvórum není splněné (nebo `TOTAL_MEMBER_COUNT` není nastavené), appka výsledek nezobrazuje, jen hlášku o neplatnosti; admin může volbu znovu otevřít.
- Váha hlasu (`voterWeight()` v `src/lib/nocodb.ts`) zůstává 1 pro `member`, 1/3 pro `supporter`.
- Pořadí, ve kterém kandidátky dosáhly kvóty (`tally.mandates.elected`), určuje délku mandátu (`assignTermYears()` v `page.tsx`, běží také na klientovi): spodní polovina zvolených dostává zkrácený jednoletý mandát a bude se převolovat jako první, horní polovina plný dvouletý mandát. Cíl je postupná rotace, kdy se vždy obměňuje jen část obsazených míst. Tohle je rozhodnutí z konverzace se zadavatelem, není to v jednacím řádu.
- Nezvolené kandidátky se pro `election.allowsSubstitutes` dopočítají druhým průchodem stejného algoritmu nad zbylými kandidátkami (`tally.substitutes`).
- Los při shodě hlasů (bod 2.2.1, 2.3.2d.iii jednacího řádu) je **skutečná náhoda hozená jednou, ne přepočítávaná při každém zobrazení**. `getOrCreateTieBreakSeed()` v `src/lib/nocodb.ts` vygeneruje (`node:crypto` `randomBytes`) a uloží skutečně náhodný seed do sloupce `tie_break_seed` v tabulce `Stavy voleb` při prvním zobrazení výsledků po uzavření volby. `computeTally()` z tohoto seedu deterministicky odvozuje všechna losování uvnitř výpočtu (`createSeededRandom()` v `tally.ts`, mulberry32) — výpočet tak zůstává čistá funkce na klientovi, ale výsledek je stejný napořád. **Sloupec `tie_break_seed` musí existovat v NocoDB** (viz `docs/nocodb-schema.md`), jinak appka los neuloží a při shodě se výsledek bude měnit při každém přepočtu.

## Přihlašovací jména

`createVoterUsername()` převádí celé jméno na malá písmena bez diakritiky: první jméno a tečka, další části příjmení podtržítky. Například `Jana Nováková Svobodová` se změní na `jana.novakova_svobodova`. Kolize se odmítne; nevymýšlej automatické číslování bez explicitního rozhodnutí zadavatele.

## UI a obsah

- Komunikace je česky.
- Vizuál navazuje na `hnutikruh.cz`: teplé pozadí, růžová `#ff8080`, petrolejová `#22686c`, velké měkké plochy a logo Kruhu.
- Názvy voleb, kandidátky a odkazy pocházejí z `podklady/` v rodičovském workspace a z `src/lib/elections.ts`.
- Patička má udržovat odkazy na hlavní web `https://www.hnutikruh.cz/`.

## Pracovní postup

1. Před úpravou čti nejbližší vlastníka chování a aktuální stav souborů; workspace může být rozpracovaný.
2. Upravuj malé, související části a neměň bez důvodu veřejný datový kontrakt NocoDB.
3. Po změně TypeScriptu nebo API spusť alespoň `npm run lint`; před předáním větší změny také `npm run build`.
4. Nezaváděj novou autentizační knihovnu, pokud k tomu není jasný požadavek. Stávající řešení používá vestavěné `node:crypto` záměrně.
