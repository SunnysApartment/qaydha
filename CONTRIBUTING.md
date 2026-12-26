# Contributing to Qaydha

Thank you for helping. Fixes, translations, tests and clearer words are all welcome.

## Before you start

- For a small fix, open a pull request.
- For a new feature, open an issue first, so you don't build something that can't be merged.
- For a security problem, follow [SECURITY.md](SECURITY.md) instead.

## Set up

Follow [Run your own copy](README.md#run-your-own-copy). Use your own Supabase project with made-up data.

## Send a change

1. Fork the repository and make a branch.
2. Keep the change to one thing.
3. Run the checks: `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`.
4. Open the pull request, and say what changes for the person using the app.

Some rules keep the app in one piece:

- **Both languages.** Every text goes in `src/i18n/en.ts` and `src/i18n/ar.ts`. Look at your page in Arabic too.
- **Help.** If people will see the change, update `src/help/guides.ts` in both languages.
- **Database.** Add a new file in `supabase/migrations/`; never edit one that is already there. A new table needs
  row-level security, and a check in `supabase/tests/local/`.
- **Tests.** New logic comes with a test, above all when it touches money.
- **Packages.** Prefer what is already here. If you add one, run `npm run licences`.
- **Made-up data only.** No real names, amounts, phone numbers or keys, in the code or in screenshots.

## How your change gets in

Qaydha is developed in a private repository, and this one is its public copy. When your pull request is accepted, it
is added there with you as the author, then arrives here with the next update. Your pull request is then closed with a
link to that update, so it can say "Closed" rather than "Merged". The credit is still yours.

## Licence

By sending a change you agree that it is shared under the project's [MIT licence](LICENSE), and that it is yours to
share. The Qaydha name and logo are not part of that licence; see [BRAND.md](BRAND.md).

Please also read the short [code of conduct](CODE_OF_CONDUCT.md).
