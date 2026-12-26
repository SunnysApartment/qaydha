# قيدها · Qaydha — brand in the app

The app's identity comes from the Qaydha brand board. Its clean files are in `Qaydha-Brand-Kit/` and
`Qaydha-Brand-Kit.zip` (kept in the project folder, outside git); the kit's `README.md` says how they were made.

The app was first called Raqib, then 2yed Ya Hamdun (قيد يا حمدون). Some inside names still say Raqib on purpose
(storage keys, the `X-Raqib-*` headers, `app: 'Raqib'` in backups), so saved data and old backups keep working.
Users never see them.

## Name

- Arabic: **قيدها**. English: **Qaydha**.
- Installed app (`public/manifest.webmanifest`): name "قيدها - Qaydha", short name "قيدها".
- The logo always shows both lines, Arabic over English, laid out left to right as the board draws it.

## Logo in the app

`src/components/Logo.tsx`: the white logo on the blue bars, beside the name in the top bar and side menu, above it
on the sign-in, lock and welcome screens.

| File | What it is |
|---|---|
| `public/brand/qaydha-logo-horizontal-white.svg` | Mark beside the name, white, for the bars |
| `public/brand/qaydha-logo-stacked-white.svg` | Mark above the name, white, for the sign-in, lock and welcome screens |

Both are vector files traced from the board, so they stay sharp at any size. Other colours and layouts are in the kit.

## App icons

`apple-touch-icon.png`, `pwa-192.png`, `pwa-512.png` and `pwa-maskable-512.png`: the white mark on a solid `#103BCB`
square (phones round the corners themselves; no see-through pixels, which iPhones show as black). `favicon.png` is a
rounded blue tile for browser tabs. They come from the kit's `for-the-app/`.

## Link preview

`public/brand/link-preview.png` (1200 × 630): the white logo and the sign-in line on plain blue. Apps like WhatsApp
show it when the app's link is shared. The tags are in `index.html` and use the full web address, so change them if the
app moves. It is left out of the files phones keep for offline use.

The sign-in emails (`docs/setup/emails/`) use the same picture on top.

## Colours

The board's colours, as the app's tokens in `src/index.css`:

| Board name | Hex | In the app |
|---|---|---|
| Primary | `#103BCB` | Top bar and side menu (`--brand`), buttons and links in light mode |
| Accent | `#4778FF` | Buttons and links in dark mode, lightened to `#6F93FF` so they read on navy |
| Dark | `#101C3D` | Text in light mode; cards in dark mode |
| Background | `#EEF2FF` | Page background in light mode |

- Dark mode: background `#0B1430`, cards `#101C3D`, bars `#0C2C99`.
- Status is never colour alone (always a word or an icon too, as "Overdue" does).

## Type

- The board's typefaces: **Plus Jakarta Sans** for English text and numbers, **IBM Plex Sans Arabic** for Arabic
  (`@fontsource-variable/plus-jakarta-sans`, `@fontsource/ibm-plex-sans-arabic`, both under the SIL Open Font License).
- One stack, `'Plus Jakarta Sans Variable', 'IBM Plex Sans Arabic'`: Arabic letters fall through to IBM Plex Sans
  Arabic, Latin digits stay in Plus Jakarta Sans.
- Only what the app shows is loaded (`src/fonts.css`): Plus Jakarta Sans Latin and Latin-extended (one variable file
  each), and IBM Plex Sans Arabic's Arabic letters in weights 400, 500, 600 and 700.
- Amounts use tabular figures, so columns of money line up. IBM Plex Sans Arabic's own digits (١٢٣) are not tabular,
  so with Arabic digits a column of amounts lines up less neatly.
- The logo doesn't use these fonts: its letters are drawn, not typed.
