# Security

Qaydha holds people's money records, so security reports come first.

## Report a problem privately

Open the [Security tab](https://github.com/SunnysApartment/qaydha/security) and choose **Report a vulnerability**.
Only the maintainer can read it. Please don't open a public issue for a security problem.

Say what you found, how to repeat it, and what someone could do with it. Qaydha is looked after by one person in their
free time: expect a first answer within a week or so. You will be credited in the fix if you want to be.

## Please test on your own copy

[Run your own copy](README.md#run-your-own-copy) with your own free Supabase project. On the live app, don't try to
reach other people's data, run automatic scanners, or slow the service down.

## What is covered

The code on the `main` branch, and the live app. There are no older versions to support.

## How data is protected

- Row-level security is on for every table: the database itself refuses to show one account's rows to another.
  `supabase/tests/local` checks this for every change.
- The app only holds Supabase's publishable key, which is meant to be public. No secret key belongs in this repository,
  in an issue or in a pull request.
- The built app has a content security policy: no scripts from other sites.
- Checks on pull requests from forks get no secrets.
