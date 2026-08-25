# NocoDB: struktura hlasování a přihlášení

Aplikace má tři tabulky NocoDB. API token, administrátorské heslo i podpisový klíč relace zůstávají výhradně na serveru v `.env.local`.

Systémové primární klíče (`Id`/`id`) se napříč instalacemi NocoDB liší velikostí písmen. Aplikace to zvládá — `extractId()` v `src/lib/nocodb.ts` čte `Id`, `id` i `ID` a zápisy posílají oba běžné tvary zároveň — takže na přesnou velikost písmen tohoto konkrétního sloupce nezáleží.

## 1. Tabulka `Voliči`

| Název sloupce | Typ NocoDB | Povinné | Nastavení / význam |
| --- | --- | --- | --- |
| `Id` | ID | ano | Automaticky vytvořený primární klíč. |
| `full_name` | Single line text | ano | Jméno a příjmení voličky nebo voliče. |
| `username` | Single line text | ano | Přihlašovací jméno ve formátu `jmeno.prijmeni`; nastav jedinečný index. |
| `password_hash` | Long text | ano | Hash hesla ve formátu `scrypt$...`; heslo se sem nikdy neukládá v čitelné podobě. |
| `is_active` | Checkbox | ano | Zaškrtni při založení. |
| `voter_type` | Single select | ano | `member` (členka/člen) nebo `supporter` (příznivectvo). |

Administrátor po založení osoby uvidí v aplikaci jednorázově login a vygenerované heslo. Heslo se později nedá zobrazit, pouze obnovit; původní hash se při obnově přepíše.

`voter_type` rozhoduje o váze hlasu při výpočtu výsledků: členka/člen má plnou hodnotu hlasu, příznivectvo třetinovou (bod 2.1.5 jednacího řádu). Váhu používá `src/lib/tally.ts` přes `voterWeight()` z `src/lib/nocodb.ts`; hodnota se nastavuje jednou při založení voliče v administraci a nelze ji později v aplikaci změnit (jen přímo v NocoDB).

## 2. Tabulka `Stavy voleb`

| Název sloupce | Typ NocoDB | Povinné | Nastavení / význam |
| --- | --- | --- | --- |
| `Id` | ID | ano | Automaticky vytvořený primární klíč. |
| `election_key` | Single line text | ano | `predsednictvo`, `dohled` nebo `rozhodci-rizeni`; nastav jedinečný index. |
| `status` | Single select nebo Single line text | ano | Jedna z hodnot `preview`, `open`, `closed`. |
| `tie_break_seed` | Single line text | ne | Vyplňuje appka sama (viz níže), nezasahuj do ní ručně. |

Neexistující záznam znamená `preview`. V tomto stavu si lze volební lístek zobrazit, ale nelze ho odevzdat. `open` povolí odevzdání i změnu vlastního hlasu, `closed` obojí zablokuje.

**`tie_break_seed`** — když dojde při výpočtu výsledků ke shodě hlasů (bod 2.2.1, 2.3.2d.iii jednacího řádu), musí se rozhodnout losem. Appka při prvním zobrazení výsledků po uzavření volby vygeneruje skutečně náhodný seed (`getOrCreateTieBreakSeed()` v `src/lib/nocodb.ts`) a uloží ho sem; z tohoto jednou hozeného seedu se pak deterministicky odvozují všechna losování uvnitř výpočtu (`src/lib/tally.ts`), takže výsledek zůstává stejný při každém dalším zobrazení, i když se výpočet sám pokaždé znovu spouští v prohlížeči. **Musíš přidat tento sloupec do tabulky ručně, jinak appka neuloží los a při shodě hlasů se výsledek bude měnit při každém novém zobrazení.**

## 3. Tabulka `Hlasovací lístky`

| Název sloupce | Typ NocoDB | Povinné | Nastavení / význam |
| --- | --- | --- | --- |
| `Id` | ID | ano | Automaticky vytvořený primární klíč. |
| `ballot_key` | Single line text | ano | Klíč ve formátu `volba:username`; nastav běžný index, ne jedinečný, protože jedna volba má historii revizí. |
| `election_key` | Single line text | ano | Identifikátor volby. |
| `voter_key` | Single line text | ano | Přihlašovací jméno (`username`) z tabulky `Voliči`; heslo ani interní číselné Id se do hlasu neukládá. |
| `ranking_json` | Long text | ano | JSON pole jmen kandidátek od první preference po poslední. |
| `submitted_at` | DateTime | ano | Čas přijetí hlasu v UTC. |
| `revision` | Number | ano | Pořadí verze téhož hlasu. |
| `is_current` | Checkbox | ano | `true` označuje jedinou platnou, poslední verzi hlasu. |

`is_current` se v odpovědích NocoDB může objevit jako `true`/`false`, `1`/`0` nebo `"true"`/`"false"` podle verze a nastavení. Aplikace proto filtruje aktuálnost lístku až po stažení dat (`isTruthy()` v `src/lib/nocodb.ts`), ne přes `where=` filtr — filtr přes `is_current,eq,true` u nekompatibilní reprezentace tiše vrátí prázdný výsledek bez chyby.

Při změně hlasu aplikace označí předchozí záznam jako `is_current = false` a uloží novou revizi. Načtený aktuální hlas se přihlášené osobě zobrazí ve vlastním lístku.

## Nastavení aplikace

1. Založ tři tabulky podle této dokumentace a zkopíruj jejich Table ID do `.env.local` podle `.env.example`.
2. Vytvoř NocoDB API token s minimálním nutným oprávněním číst, vytvářet a upravovat záznamy těchto tří tabulek.
3. Nastav silné `ADMIN_PASSWORD` a `SESSION_SECRET`. Příkaz `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` vytvoří vhodný podpisový klíč.
4. Tabulku NocoDB ani její API token nevystavuj veřejně. Token ani žádná z výše uvedených proměnných nesmí mít prefix `NEXT_PUBLIC_`.
5. Vyplň `TOTAL_MEMBER_COUNT` aktuálním celkovým počtem členek/členů hnutí. Používá se jako jmenovatel při ověřování 50% kvóra ve výsledcích (`/api/results/[electionId]`) a je nezávislý na počtu záznamů v tabulce `Voliči` (ta obsahuje jen osoby s hlasovacím účtem). Při změně počtu členstva hodnotu ručně aktualizuj.

## Bezpečnostní hranice

Hesla voličů se hashují algoritmem `scrypt` se samostatnou náhodnou solí. Přihlášení nastaví podepsanou `HttpOnly`, `SameSite=Strict` relaci na 12 hodin. Server z relace určí přihlašovací jméno (`username`) konkrétní osoby a při každém odevzdání kontroluje stav volby; klient tedy nemůže podvrhnout jméno jiného voliče ani odevzdat hlas do neotevřené volby.
