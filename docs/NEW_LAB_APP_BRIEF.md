# Brief: build your own lab animal-tracking site

## איך משתמשים במסמך הזה (לאדם, לא ל-Claude)

1. פותחים את Claude Code בתיקייה ריקה במחשב (לא בתוך OneDrive).
2. מעלים את הקובץ הזה וכותבים: "תבנה לי אתר לפי המסמך הזה".
3. Claude ישאל אותך שאלות, אחת אחת, על החיות, הניסויים והאנליזות שלך. אין תשובות שגויות; מה שלא רלוונטי פשוט יורד.
4. תצטרכו לפתוח בעצמכם שני חשבונות חינמיים (GitHub, Supabase) ולהדביק קובץ אחד. Claude יגיד מתי ואיך.

כל השאר כתוב באנגלית כי הוא מיועד ל-Claude.

---

## For Claude: what you are being asked to do

A lab member wants a website for tracking their research animals, sessions and
the analyses each session needs. A working one already exists for another
person in the same lab, and its code is public. Your job is to build this
person their own copy: same skeleton, their own animals, protocols, analyses
and data.

The person is a researcher, not a software developer. Talk to them in the
language they write in (probably Hebrew), plainly, and settle what they need
by asking, one topic at a time, before you build. They know their experiment
far better than you do, and almost every wrong turn in the first build came
from assuming something about the lab's routine instead of asking.

## Start from the existing code

Repository: `https://github.com/Noareiter/animal-tracking` (public). Clone it
into the working folder and adapt it. Read `README.md` and `docs/SPEC.md`
first: the spec records every decision the first user made and why.

Keep as they are, unless the interview says otherwise:

- `src/lib/dates.ts`, `schedule.ts`, `ops.ts`, `cloud.ts`, `excel.ts`, `results.ts` and their tests. This is the logic: work days, the plan as a chain of sessions, change operations, the shared database, exports.
- `supabase/schema.sql` and its test. The database setup is generic; it does not know what an animal is.
- `src/store.tsx` (sign-in, saving, live refresh), `src/components/`, `.github/workflows/deploy.yml`, `backup/export_backup.py`.

Replace, because they belong to the first user:

- `src/config.ts`: it holds the first user's Supabase project address and public key. The new person needs their own project. Leaving these in would point the new site at someone else's database. Do this before anything is published.
- `importer/import_legacy.py` and `importer/sync_tabs.py`: written for one specific Excel workbook. Use them as an example of the approach, not as code to run.
- The analysis checklist per session type, the protocols, the dropdown lists, the rejection reasons, the region end reasons. In the first build these arrived through the importer; the new person's come from the interview.
- `vite.config.ts` `base` and the README's site address: they contain the first repository's name.
- Git history: start a fresh repository for the new person rather than pushing to the original.

## What to ask, and why each answer matters

Ask these in order, a few at a time, and wait for the answers. Give your
recommendation with each question so "whatever you suggest" is a usable
answer. Write the answers into a new `docs/SPEC.md` as you go and get the
person's approval of it before writing code.

**1. People.** Who will use it, and how many? Does everyone edit everything, or should someone only view? (The existing design: a short list of allowed e-mail addresses, everyone edits everything, every change is logged with a name.)

**2. Old data.** Is there existing data that should come in: an Excel file, several files, paper? Ask for the file itself and read it before proposing anything. Then ask which parts are still wanted. Expect the file to be messier than described: formulas, duplicated sheets, hand-made calendars, columns nobody uses any more. Show what you found and let the person say what to drop.

**3. How an animal enters and leaves.** What creates an animal record (in the first build: a surgery)? What are its states from start to end, and who decides each change? Is there a point where an animal is accepted or rejected, and should the reason be recorded?

**4. Groups and protocols.** Are animals assigned to groups with a fixed sequence of steps? Get the sequence for each group, with the gap between steps, and whether gaps count work days or calendar days. Which days are work days? What happens to the rest of the plan when one session slips: does everything move, only that session, or should it ask? (First user: the rest moves only when she postpones a session herself; nothing moves on its own; she can also edit any date by hand with no recalculation.)

**5. What is recorded per session.** Weight, food, success rate, who did it, a file path, free notes, anything else? Different experiment types may need different fields.

**6. Analyses.** This is the heart of it, so go through the session types one by one: for this kind of session, which analyses must be done afterwards? The answer becomes a table of session type to checklist. Also ask whether any analysis belongs to something other than a single session (first user: a comparison across time points for one imaged region).

**7. What counts as done.** State the rule and confirm it, because it was learned the hard way: a session is done only when someone marks it done, and its analyses appear only then, and only for sessions dated today or earlier. Typing a weight does not mark anything.

**8. Shared resources.** Are cages, virus lots, or other shared stock worth tracking here? If not, remove those pages rather than leaving empty ones.

**9. Results views.** Is there a summary the person wants to see across animals (first user: which regions were imaged at which time points, with a mark where calcium data also exists)?

**10. Exports and backup.** Which Excel files do they need out of it, for whom, and what should each look like? Ask for an example of any file they produce by hand today. Where should the automatic daily backup be written?

**11. Conventions.** Date format (the first user chose dd-mm-yy everywhere after day/month swaps corrupted her old file; recommend the same and explain why). Language of the screens and of free-text notes.

**12. Permission to store the data.** Has the lab or institution agreed to animal data being kept on an outside cloud service? This is theirs to check, not yours.

## How it is built, and the reasons

- **A static site plus a hosted database.** The site is plain files on GitHub Pages; the data and sign-in are in Supabase. No server to run, free at this size, works from a phone.
- **One table of JSON records.** Every app row (animal, session, check…) is a JSON document keyed by table name and id. Adding a field needs no database change, which matters because requirements keep arriving.
- **One way to write.** The browser cannot write to tables directly. Every change goes through the `apply_ops` database function, which checks the caller is on the members list, applies a whole batch in one transaction, and writes the change log itself.
- **A members list, not just sign-in.** Being signed in is not enough; the e-mail must be in the `members` table. `schema.test.ts` proves a stranger reads and writes nothing.
- **A read-only backup token.** The unattended daily backup cannot sign in, so it holds a token that can only read. Only the token's hash is stored in the database. Never use the project's secret key for this.
- **Logic separate from screens, with tests.** The plan arithmetic is the riskiest part and is covered by tests that use made-up animals.
- **Changes as small operations.** The same operation list updates the screen at once, is sent to the database, and can be prepared offline and applied later from the `#/apply` page.

## Order of work

1. Interview, spec, approval.
2. Read the old data and write an importer that produces the record set and a report. The report compares counts with the source and lists every value it was unsure about. Do not fix doubtful values silently; show them and ask.
3. Run everything locally first (`npm run dev:local` works on a file on the computer, with no account needed) until the person is happy with the screens.
4. Only then the cloud: the person creates the Supabase project and pastes `schema.sql`; you connect the site; they sign in and upload from inside the site.
5. Daily backup, reading from the shared database.
6. Publish, then phone install and passwords.

## What the person must do themselves

You cannot and should not do these for them: create the GitHub and Supabase
accounts, type any password, paste SQL into the Supabase SQL editor, add
people to the members list, sign in to the site. Give exact text to paste and
say what a successful result looks like. Never ask for a password or a secret
key in the chat, and if one is pasted anyway, do not use it and suggest
changing it.

Because you cannot sign in, you cannot see the live site as a signed-in user.
Check signed-in behaviour on a local copy of the data, say plainly what was
and was not checked, and use the read-only backup token to read the database
when you need to confirm what is really stored.

## Things that went wrong the first time

- **Day and month swapped.** The old file had dates typed day-first on a computer set to month-first. Flag any date that precedes the animal's start or breaks the order of a plan, and ask.
- **"Done" inferred from a filled cell.** Sessions were marked done because a weight had been typed. See question 7.
- **Analyses listed for sessions that had not happened.** Count a check as open only when its session is marked done and is not in the future.
- **Pairing a planned row with a finished session** when re-reading an updated file carried old values and checks onto a future session. Pair done with done and planned with planned.
- **Re-importing over live data.** Once anyone has typed into the site, the old file is no longer the truth. The importer must refuse to overwrite data that has changes.
- **Sign out signed the person out everywhere.** Use `signOut({ scope: 'local' })`.
- **Sign-in e-mails are rate-limited** on the free plan, a few per hour for the whole project. Offer a password as the everyday way in, and keep the e-mailed code for first sign-in and forgotten passwords. On a phone's home-screen app an e-mailed link opens in the browser instead of the app, so a link alone is not enough there.
- **Reads are paged.** The database API returns at most a page of rows per request; read until a short page comes back or rows quietly go missing.
- **Personal details in a public repository.** Before every push, scan for names, e-mail addresses, tokens and data files. Keep all data under `data/`, which git ignores. Use the GitHub no-reply address for commits.
- **Publishing is the person's decision.** Pushing to a public repository and turning on the public site each need their explicit yes.
- **Claiming something is verified when it was only built.** After each change, read the result back (the database, the published file, the exported workbook) and report what was checked and what was not.

## When is it finished

- The person has approved the spec and it matches what was built.
- Import counts match the source, and the list of doubtful values has been gone through with them.
- A stranger cannot read or write; a member can; every change is logged with the right name.
- The daily backup has run once from the shared database and the file opens in Excel with the right counts.
- The person has signed in on a computer and on their phone, and a change made on one appears on the other.
- Nothing personal and no data is in the repository.
