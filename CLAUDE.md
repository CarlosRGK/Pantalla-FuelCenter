# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

Pantalla-FuelCenter is a minimal static web page ("Pantalla de Correos" / "Screen of Emails") intended to display incoming emails from a ZohoMail account, deployed as a Netlify site. The codebase is currently a bare-bones prototype: no build tooling, package manager files, tests, or linting are set up yet.

## Repository structure

- `index.html` — the single page, in Spanish. Renders an `#emails` container and loads `app.js`.
- `app.js` — client-side script. Currently just sets placeholder text in `#emails`; it does not yet call the Netlify function or render real email data.
- `netlify/functions/getEmails.js` — a Netlify serverless function (AWS Lambda-style `handler(event, context)`) that fetches messages from the ZohoMail API (`https://mail.zoho.com/api/accounts/{accountId}/messages`) using a bearer-style `Zoho-oauthtoken` header, and returns the raw JSON response.

There is no build step: `index.html` and `app.js` are served as-is. `netlify/functions/getEmails.js` is picked up automatically by Netlify's Functions runtime (default functions directory).

## Architecture / data flow

1. Netlify hosts `index.html`/`app.js` as static assets and `netlify/functions/getEmails.js` as a serverless function (reachable at `/.netlify/functions/getEmails` once deployed).
2. `getEmails.js` reads `ZOHO_TOKEN` and `ZOHO_ACCOUNT_ID` from environment variables (configured in the Netlify dashboard, not in the repo) and proxies a request to the ZohoMail REST API, returning the JSON body with `statusCode: 200`.
3. `app.js` is meant to call this function and render the results into the `#emails` div, but that wiring has not been implemented yet — it only shows a static "Esperando conexión con ZohoMail..." placeholder.

## Known gaps to be aware of

- `getEmails.js` imports `node-fetch`, but there is no `package.json` in the repo declaring it (or any other dependency). Before this function will run on Netlify, a `package.json` (with `node-fetch` listed) needs to be added, either at the repo root or in `netlify/functions/`.
- `getEmails.js` does not check `response.ok` or handle ZohoMail error responses before returning `statusCode: 200`.
- There are no tests, lint config, or CI workflows in this repository yet.

## Development

Since there is no build tooling, you can open `index.html` directly in a browser to view the static markup, or serve the directory with any static file server for local testing. To exercise `netlify/functions/getEmails.js` locally, use the Netlify CLI (`netlify dev`) with `ZOHO_TOKEN` and `ZOHO_ACCOUNT_ID` set in the environment — note this requires adding the missing `package.json`/dependencies first (see above).
