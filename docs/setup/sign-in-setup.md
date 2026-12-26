# Sign-in setup (Stage 1)

Steps only you can do, because they use your accounts and keys. Never share them with anyone. About 15 minutes.
Do parts A–C before or right after merging Stage 1. Part D (Google) can wait.

## A. A Gmail "app password" (lets Supabase send emails from your Gmail)

1. Open https://myaccount.google.com/security and make sure **2-Step Verification** is on (Google requires it).
2. Open https://myaccount.google.com/apppasswords.
3. Name it `Supabase` and press **Create**.
4. Copy the 16-letter password it shows. Google shows it only once; keep the window open until step B is saved.

## B. Supabase: send emails through Gmail

Supabase dashboard → your project → **Authentication** → **Emails** → **SMTP Settings** → turn on **Enable custom SMTP**:

| Field | Value |
|---|---|
| Sender email | `your-address@gmail.com` |
| Sender name | `قيدها` |
| Host | `smtp.gmail.com` |
| Port | `465` |
| Username | `your-address@gmail.com` |
| Password | the 16-letter app password from A |

Press **Save**.

## C. Supabase: sign-ups, addresses and the two emails

1. **Authentication → Sign In / Providers → Email**:
   - **Allow new users to sign up**: on (it already is).
   - **Confirm email**: on.
   - **Minimum password length**: `8`.
   - Press **Save**.
2. **Authentication → URL Configuration**:
   - **Site URL**: `https://qaydha.sunnysapartment.com/`
   - **Redirect URLs**: add both `https://qaydha.sunnysapartment.com/` and `http://localhost:5173/`.
3. **Authentication → Emails → Templates**: for each email below, set the subject, open the **Source** tab, replace
   everything in it with the file's text, then **Save**:

   | Template | Subject | Body |
   |---|---|---|
   | **Confirm sign up** | `Confirm your email · أكّد بريدك` | [confirm-sign-up.html](emails/confirm-sign-up.html) |
   | **Reset password** | `Reset your password · استعادة كلمة المرور` | [reset-password.html](emails/reset-password.html) |
   | **Change email address** | `Confirm your new email · أكّد بريدك الجديد` | [change-email.html](emails/change-email.html) |

   The app sends no other emails, so the other templates can stay as they are. The blue picture on top is
   `public/brand/link-preview.png` on the live site: keep its name and place, or emails already sent lose it.

Why these links: they work on any phone or computer, and the app reads them only on purpose. The default links
work only in the same browser that asked.

## D. Google sign-in (any time)

1. Open https://console.cloud.google.com and create a project named `Qaydha`.
2. **APIs & Services → OAuth consent screen**:
   - choose **External**, app name `Qaydha`, your email as support and developer contact;
   - save, then **Publish app**.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - **Application type**: Web application.
   - **Authorized redirect URIs**: `https://<your-project>.supabase.co/auth/v1/callback`.
   - Press **Create**, then copy the **Client ID** and **Client secret**.
4. Supabase → **Authentication → Sign In / Providers → Google**:
   - turn it on;
   - paste the Client ID and Client secret;
   - press **Save**.

The "Continue with Google" button appears on the sign-in page by itself once Google is on. Nothing else to change in
the app.

## E. Face ID / fingerprint sign-in (Stage 5)

1. Supabase dashboard → your project → **Authentication** → **Passkeys** → turn on **Enable Passkey authentication**.
2. Fill in:

   | Field | Value |
   |---|---|
   | Relying Party Display Name | `Qaydha` |
   | Relying Party ID | `qaydha.sunnysapartment.com` |
   | Relying Party Origins | `https://qaydha.sunnysapartment.com` |

3. Press **Save**.

Then, in the app: **Profile → Security → Face ID / fingerprint sign-in → Turn on for this device**, once on each
phone or computer. The sign-in page then shows **Sign in with Face ID or fingerprint**.

Face ID sign-ins are tied to the address `qaydha.sunnysapartment.com`. If the app moves to another web address,
each person turns Face ID on again (Supabase's rule, it can't carry over).

The **PIN lock** needs no setup: Profile → Security → PIN lock on this phone.

## F. The demo (Stage 6)

1. Supabase dashboard → your project → **Authentication** → **Sign In / Providers** → turn on **Allow anonymous
   sign-ins** → **Save**.
2. Optional, if strangers ever abuse it: **Authentication → Rate Limits** caps anonymous sign-ins per hour (default
   30 per IP address); a CAPTCHA can be added later.

The sign-in page then shows **Try the demo**. Each visitor gets a private throwaway account filled with sample data,
marked DEMO on every page. Demo accounts unused for 7 days are deleted automatically every night.

## G. Test accounts

Use Gmail's "+" trick: `your-address+test1@gmail.com`, `+test2`… are new accounts whose emails all arrive in
your inbox. Create them from **Create an account** on the sign-in page.
