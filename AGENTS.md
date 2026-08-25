<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project Instructions: Hlasování Hnutí Kruh

Před větší změnou si přečti [CLAUDE.md](CLAUDE.md). Obsahuje architekturu, NocoDB kontrakt, stavy voleb, vizuální konvence a ověřovací postup této aplikace.

### Neporušitelné bezpečnostní zásady

- Tajemství z `.env`/`.env.local` (`NOCODB_API_TOKEN`, `ADMIN_PASSWORD`, `SESSION_SECRET`) nikdy nevypisuj, necommituj a nevystavuj proměnnou s prefixem `NEXT_PUBLIC_`.
- Hesla voličů ukládej jen jako `scrypt` hash přes `src/lib/auth.ts`; čitelné heslo lze vrátit pouze při vytvoření nebo resetu.
- Každá administrátorská API trasa musí na serveru vyžadovat relaci s rolí `admin`.
- Hlas musí být na serveru svázaný výhradně s `session.username`. Nikdy nepřebírej identitu voliče z klientského requestu.
- API `/api/votes` musí vždy ověřit roli `voter`, kompletní platné pořadí a stav volby `open` uložený v NocoDB. Vypnuté tlačítko v UI není ochrana.

### Data a ověření

- NocoDB používá tabulky `Voliči`, `Stavy voleb` a `Hlasovací lístky`; přesné názvy sloupců jsou v [docs/nocodb-schema.md](docs/nocodb-schema.md). Hlasy se párují s voličem přes `voter_key` (username), ne přes číselné Id.
- `ballot_key` na tabulce hlasů nesmí být jedinečný, protože jeden hlas má historii revizí.
- Systémový primární klíč NocoDB se napříč instalacemi liší velikostí písmen (`Id`/`id`/`ID`); `extractId()` v `src/lib/nocodb.ts` to řeší při čtení, zápisy posílají obě běžné varianty. Při chybě „Column alias ... not found" nejdřív zkontroluj přesný název sloupce v NocoDB.
- Kandidátky a tři volby jsou pevně definované v `src/lib/elections.ts`; neměň je bez aktualizace podkladů a odkazů na rozpravy. Pole `seats` a `allowsSubstitutes` řídí výpočet výsledků.
- `voter_type` (`member`/`supporter`) u každého voliče určuje váhu hlasu (1 vs. 1/3) ve výpočtu výsledků; admin API i formulář pro založení voliče ho vyžadují.
- Výpočet výsledků je v `src/lib/tally.ts` a **běží na klientovi** (importuje se přímo do `page.tsx`), server jen dodá anonymizovaná data přes `GET /api/results/[electionId]`. Je to port referenční implementace z https://badit.cz/TEST/kruhstv/ (odkaz z jednacího řádu), quota-based STV s rozšiřováním hlasu a surplus transferem, ověřený proti výstupu reference - viz [CLAUDE.md](CLAUDE.md#výpočet-výsledků-a-rotace-mandátů). Než algoritmus měníš, znovu ho tam ověř.
- Pořadí zvolených z výpočtu (`tally.mandates.elected`, pořadí dosažení kvóty) určuje délku mandátu (spodní polovina 1 rok, horní polovina plný mandát) přes `assignTermYears()` v `src/app/page.tsx` — to je rozhodnutí z konverzace se zadavatelem, ne z jednacího řádu.
- Kvórum se počítá z `TOTAL_MEMBER_COUNT` v `.env`, ne z počtu záznamů v tabulce `Voliči`.
- Los při shodě hlasů je skutečná náhoda hozená jednou a uložená do `tie_break_seed` v tabulce `Stavy voleb` (`getOrCreateTieBreakSeed()`), ne `Math.random()` volané při každém přepočtu. `tally.ts` z tohoto seedu deterministicky odvozuje losování (`createSeededRandom()`).
- `saveBallot()` je obalená zámkem v paměti procesu (`withLock` v `src/lib/nocodb.ts`), aby souběžná odevzdání hlasu nevytvořila dva aktuální lístky.
- Po změnách TypeScriptu nebo API spusť `npm run lint`; před předáním větší změny také `npm run build`.
