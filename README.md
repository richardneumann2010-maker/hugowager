# HugoWager

Cloudflare Pages project: static website in `public/`, server-side HugoAuth/HugoPay routes in `functions/`, and the D1 schema in `migrations/`.

Copy the contents of this folder into the root of the GitHub repository. In Cloudflare Pages use Framework `None`, leave Build command blank, and set Build output directory to `public`. Then follow [SETUP.md](SETUP.md) to bind D1 and set encrypted HugoSMP secrets.

Do not upload `.dev.vars` or real credentials. `.dev.vars.example` contains placeholders only.
