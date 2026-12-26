[![Qaydha: write it down, see where it went](docs/images/banner.webp)](https://qaydha.sunnysapartment.com/)

# Qaydha · قيدها

[![Checks](https://github.com/SunnysApartment/qaydha/actions/workflows/deploy.yml/badge.svg?branch=main)](https://github.com/SunnysApartment/qaydha/actions/workflows/deploy.yml)
[![Version](https://img.shields.io/github/package-json/v/SunnysApartment/qaydha?label=version&color=4778FF)](CHANGELOG.md)
[![Code: MIT](https://img.shields.io/badge/code-MIT-103BCB)](LICENSE)
[![Brand: all rights reserved](https://img.shields.io/badge/brand-all_rights_reserved-101C3D)](BRAND.md)

A free money app for everyday life in Egypt: what you spend, what you earn, what is due next, and what is safe to
spend until the month ends. It works in Arabic and English, on phones and computers, and with no internet.

**[Open Qaydha](https://qaydha.sunnysapartment.com/)** and create a free account, or tap **Try the demo** to look
around with sample data. The [landing page](https://sunnysapartment.github.io/qaydha/) shows more of it.

![Four pages of the app on a phone: dashboard, bills, gam3ya and reports](docs/images/phones.webp)

## What it does

- **Money:** expenses, income, transfers and several wallets, such as cash, cards and Vodafone Cash, in more than one currency.
- **Bills:** subscriptions, salaries, and home bills for electricity, water, gas and internet, with reminders of what is due.
- **Commitments:** loans you gave or took, installments, gam3ya (savings circles) and savings goals.
- **Work:** clients, freelance projects and their payments.
- **Life:** a page per family member, shopping and pharmacy lists, tasks, notes, a calendar, and car fuel and costs.
- **Reports:** by month and by year, with a forecast of the months ahead.
- **Help:** a guide to every page, in both languages, inside the app.

Every page works in English and in Arabic, from the left and from the right:

![The dashboard on a computer in English, and the bills page on a phone in Arabic](docs/images/both-ways.webp)

Everything in these pictures is sample data.

## The brand

![The Qaydha mark, name, app icons, colours and typefaces](docs/images/brand.webp)

Brand identity sketched and designed by **Khaled Omar**. The mark reads as a Q and as a ق, with one arrow for money
coming in and one for money going out. The name, logo and icons are all rights reserved: [BRAND.md](BRAND.md) says what
you may use, and how to give your own copy a look of its own.

## How it is built

```mermaid
flowchart LR
  subgraph device [Phone or computer]
    app[React app] <--> saved[(Saved copy for offline)]
  end
  app <-- HTTPS --> auth[Sign-in]
  app <-- HTTPS --> db[(Postgres, rows locked to their owner)]
  app <-- HTTPS --> files[Private files]
  subgraph supabase [Supabase]
    auth
    db
    files
  end
```

| Tool | Why it is here |
|---|---|
| [React](https://react.dev) 19 and [TypeScript](https://www.typescriptlang.org) | The screens, with types that catch many mistakes before anyone sees them |
| [Vite](https://vite.dev) 8 | Builds the app in small pieces, so a phone loads only the page it opens |
| [Tailwind CSS](https://tailwindcss.com) 4, [Radix](https://www.radix-ui.com) and [shadcn/ui](https://ui.shadcn.com) | One set of colours for light and dark, and menus that work with a keyboard and a screen reader |
| [Supabase](https://supabase.com) (Postgres) | Accounts, data and files. Row-level security keeps each account to its own rows |
| Service worker | Keeps the app working offline, and sends what you added once you are back online |
| GitHub Actions and Pages | Test every change, then publish it |

## Roadmap

- [x] Web app for phones and computers
- [x] Arabic and English, light and dark
- [x] Works with no internet
- [ ] App for iPhone and iPad
- [ ] App for Android

The two apps are planned for later, with no date set yet.

## Your data

Each account can only see its own data; the database enforces this with row-level security. You can download a backup
of your data in Settings, and delete your account in your profile. The [privacy page](https://sunnysapartment.github.io/qaydha/privacy.html)
says what is kept and where. One person runs the app as a side project, so keep your own backups of anything important.

## Run your own copy

You need Node.js 22.12 or newer and a free [Supabase](https://supabase.com) project.

```bash
git clone https://github.com/SunnysApartment/qaydha.git
cd qaydha
npm install
cp .env.example .env
```

1. In your Supabase project, run the files in `supabase/migrations/` in name order, or use `supabase db push`.
2. Put the project's URL and its **publishable** key in `.env`. Never use the secret or service-role key here.
3. Run `npm run dev` and open http://localhost:5173.

[The sign-in setup guide](docs/setup/sign-in-setup.md) covers emails, Google sign-in, Face ID and the demo. Use your
own web address wherever it shows this app's. Before you publish a copy, [make it yours](BRAND.md#make-your-copy-yours).

### Checks

| Command | What it does |
|---|---|
| `npm test` | 468 tests of the app's logic |
| `npm run lint` and `npm run typecheck` | Code checks |
| `npm run build` | The version to publish, in `dist/` |
| `supabase/tests/local/run.sh` | 680 checks of the database on a throwaway Postgres 16 (how to run it is at the top of the file) |

GitHub runs all of them on every pull request.

## Take part

[Contributing](CONTRIBUTING.md) explains how to send a change, and the [code of conduct](CODE_OF_CONDUCT.md) is short.
Found a security problem? [Report it privately](SECURITY.md).

## Licences

| What | Licence |
|---|---|
| The code | [MIT](LICENSE): use it, change it, sell it, and keep the copyright line |
| The Qaydha name, logo, icons, landing page and pictures | © 2026 Khaled Omar, [all rights reserved](BRAND.md) |
| Plus Jakarta Sans and IBM Plex Sans Arabic | SIL Open Font License 1.1, [full texts](site/fonts) |
| The packages the app ships with | MIT, Apache-2.0, ISC, 0BSD and OFL-1.1, [full list](public/third-party-licences.txt) |

Designed and directed by Khaled Omar.
