# The Qaydha brand

Brand identity sketched and designed by Khaled Omar. © 2026 Khaled Omar, all rights reserved.

Qaydha's code is free to use under the [MIT licence](LICENSE). Its brand is not part of that licence. Please build your
own app with the code, under your own name and look.

![The Qaydha mark, name, app icons, colours and typefaces](docs/images/brand.webp)

## What stays with Qaydha

- The names **Qaydha** and **قيدها**, when used for an app or a service
- The logo, the mark, the lettering and the app icons, in any colour
- The link preview picture, the landing page in `site/`, the screenshots, and the pictures in `docs/images/`

The code that draws the app's pages is MIT, like the rest of the code. The colour values and the two typefaces are
not claimed: the typefaces have [their own open licence](#licences-of-the-typefaces). This page does not claim a
registered trademark.

## What you can do without asking

- Say that your app is "based on Qaydha" or "made from Qaydha's code", in plain text
- Show the logo or a screenshot when you write or talk about Qaydha
- Keep the brand files in a fork you use to send changes back here

## Make your copy yours

Before you publish a copy, change these:

| What | Where |
|---|---|
| Logo in the app | `public/brand/`, shown by `src/components/Logo.tsx` |
| App icons | `public/favicon.png`, `public/apple-touch-icon.png`, `public/pwa-*.png` |
| Name on the home screen | `public/manifest.webmanifest`, `index.html` |
| Name inside the app | `app.name` and the lines that say Qaydha or قيدها in `src/i18n/en.ts` and `src/i18n/ar.ts` |
| Name in Help | `src/help/guides.ts` |
| Link preview and web address | `public/brand/link-preview.png`, the `og:` lines in `index.html` |
| Emails | `docs/setup/emails/` |
| Colours | the tokens at the top of `src/index.css`, and `theme-color` in `index.html` and the manifest |
| Landing page | remove `site/` and `.github/workflows/site.yml` |
| Pictures of Qaydha | remove `docs/images/` and `docs/brand/`, and write your own `README.md` |

To find what is left, run `git grep -iE "qaydha|قيدها"`. Keep the `LICENSE` file, with its copyright line: MIT asks
for that.

## Licences of the typefaces

Plus Jakarta Sans and IBM Plex Sans Arabic are free under the SIL Open Font License 1.1. The full texts are in
[`site/fonts/`](site/fonts) and in the [list of third-party licences](public/third-party-licences.txt).
