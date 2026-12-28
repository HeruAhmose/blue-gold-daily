# Blue-Gold Daily — True Mélange Φ

[![CI](https://github.com/HeruAhmose/blue-gold-daily/actions/workflows/ci.yml/badge.svg)](https://github.com/HeruAhmose/blue-gold-daily/actions/workflows/ci.yml)
[![Deploy](https://github.com/HeruAhmose/blue-gold-daily/actions/workflows/deploy.yml/badge.svg)](https://github.com/HeruAhmose/blue-gold-daily/actions/workflows/deploy.yml)

Proprietary. All rights reserved. See [LICENSE](LICENSE).

A saffron-hemp ready-to-drink tea. Seven pages, no framework, no build step
beyond domain injection.

## Part of TRAI

This is organ **02, Heart — biological sovereignty** in TRAI (the Tamerian
Renaissance Alliance Initiative): one living Sovereignty Stack of seven
independently viable, mutually reinforcing organs. It is not a holding company
or a disconnected portfolio. Status: **Formulation set · entity pending**.

| # | Organ · role | Venture | Status | Where it lives |
|---|---|---|---|---|
| 01 | Skeleton — material sovereignty | Tamerian Materials | U.S. provisional filed | own repo: [`tamerian-materials`](https://github.com/HeruAhmose/tamerian-materials) → [tamerian-materials.com](https://tamerian-materials.com/) |
| **02** | **Heart — biological sovereignty** | **True Mélange Φ** | **Formulation set · entity pending** | **you are here** |
| 03 | Brain — cognitive sovereignty | Queen Califia | Human-authorized command demo | own repo: [`QueenCalifia-CyberAI`](https://github.com/HeruAhmose/QueenCalifia-CyberAI) → [GitHub Pages](https://heruahmose.github.io/QueenCalifia-CyberAI/) |
| 04 | Vessels — mobility sovereignty | Mela Nation | EIN filed · early development | a page inside [`trai-portfolio`](https://github.com/HeruAhmose/trai-portfolio) (the estate) — no separate repo |
| 05 | Skin — identity sovereignty | MeLaNiNa | EIN filed · early development | a page inside [`trai-portfolio`](https://github.com/HeruAhmose/trai-portfolio) (the estate) — no separate repo |
| 06 | Hands — community reach | TechBridge Collective | Designed · not yet operating | own repo: [`techbridge-collective`](https://github.com/HeruAhmose/techbridge-collective) → [techbridge-collective.org](https://techbridge-collective.org/) |
| 07 | Lymphatic — regenerative return | The Peoples Foundation | EIN obtained · tax-exempt status pending counsel confirmation | a page inside [`trai-portfolio`](https://github.com/HeruAhmose/trai-portfolio) (the estate) — no separate repo |

Entry gate that names and links all seven: [`peoples-portfolio`](https://github.com/HeruAhmose/peoples-portfolio).

TRAI's **Mandate of Mistrust** is the constitutional and epistemic rule across
the Stack: no claim, source, model, operator, or automation receives authority
merely by assertion. Authority requires evidence, provenance, and human
authorization.

## Run

```bash
npm run check    # HTML, links, claims and public-truth guards
npm run build    # → dist/, with SITE_URL baked in
```

## The claims guard

`scripts/check-claims.mjs` runs before every build and every deploy, and blocks
both on failure. This is the piece that matters most in this repository.

The claims discipline in the technical package is only worth something if it
survives a hurried copy edit at 11pm. So it is encoded rather than remembered:

- no disease, treatment, or diagnostic claim
- no anti-aging, lifespan, or senolytic claim
- no psychedelic or vision-inducing framing
- hemp stays hempseed-derived only — CBD may appear only inside a negation
- Gardenia blue stays excluded (soy allergen, weaker heat and acid stability)
- `Affron®` identifies the branded ingredient when cited in external research;
  do not imply equivalence, a supplier agreement, or finished-product validation
- no fabricated institutional validation, no unfilled placeholders

It is negation-aware, so the FDA disclaimer keeps its "not intended to
diagnose", the product page keeps "No CBD or THC", and the discipline section
keeps its explanation of why Gardenia blue was excluded. It also checks that
required claims are still *present* — silent removal is a failure too.

Verified in both directions: five injected violations were caught, and the
clean site passes.

## Deploy

The verified public entry and canonical deployment is [GitHub Pages](https://heruahmose.github.io/blue-gold-daily/).
The former custom-domain plan is retired; it is not a service endpoint or pending
deployment. Its legacy source literal remains only as a build-time replacement token.
`scripts/build.mjs` rejects that retired hostname and subdomains if selected as
`SITE_URL`, before touching build output. No DNS or registrar action is required for
the working Pages site. Any future unrelated custom deployment would need separate
authorization and independent DNS/HTTPS verification. The build injects the selected
verified URL into canonical tags, `og:url`, sitemap, robots, and the ecosystem registry.

| Secret / variable | Type | Needed for |
|---|---|---|
| `SITE_URL` | variable | canonical, og:url, sitemap |
| `NETLIFY_AUTH_TOKEN`, `NETLIFY_SITE_ID` | secrets | Netlify |
| `VERCEL_TOKEN` | secret | Vercel |

## Forms

`join.html`'s two forms (drinkers, partners) submit through a shared
`TMForm` helper in `assets/site.js`: a hidden `_gotcha` honeypot, a real
`fetch` POST to a Formspree endpoint, a disabled/"Sending…" state for the
duration of the request, and an `aria-live` status region for the
success or failure message. Nothing is faked and nothing is queued for
later — a submission either reaches Formspree or the visitor sees a
failure message telling them so. The public endpoint is configured in
`join.html`; the built Content Security Policy permits connections and form
actions only to this site and Formspree's exact origin.
