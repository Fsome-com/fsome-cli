# FSOME command line

Find and enrich B2B contacts and companies, and read funding, acquisition and leadership signals from [FSOME](https://fsome.com), in your terminal or from an AI coding agent.

## Install

```bash
npm install -g @fsome/cli
```

or with Homebrew:

```bash
brew install fsome-com/tap/fsome
```

It needs Node.js 20 or newer.

## Sign in

```bash
fsome auth login
```

Paste your API key. Make one at [My account, API keys](https://fsome.com/my-account#api-keys). It is saved in `~/.config/fsome/config.json`, readable by you only. In scripts, set `FSOME_API_KEY` instead. No account yet: the [7-day trial](https://fsome.com) includes 1,000 contacts.

## Use

```bash
# How many are there? Counting is free.
fsome count contacts --title "VP Sales" --country Germany --has-mobile

# Get them
fsome contacts search --title "VP Sales" --country Germany --has-mobile --limit 50
fsome contacts search --title "VP Sales" --country Germany --all --out vp-sales.csv

# Fill in people and companies you already have
fsome contacts enrich --email jane@example.com
fsome contacts enrich --name "Jane Doe" --domain example.com
fsome companies enrich --domain example.com
fsome companies contacts 1001 --level c_level --level vp

# Signals
fsome funding search --type series_a --within past7
fsome acquisitions search --within past30
fsome leadership search --change joined --title "chief revenue" --within past7
fsome news search --title "raises" --within past7

# Your saved searches: only contacts that are new since the last call
fsome saved-searches list
fsome saved-searches contacts 9001 --feed weekly-report

# Account
fsome usage
fsome filters contacts
fsome mcp config --client cursor
```

Add `--help` to a search to see its filters. Any filter of the API also works as JSON: `--filters '{"revenue_usd":{"min":1000000}}'`.

## Output

A table in the terminal, JSON when the output goes to another program. Choose with `--output table`, `json` or `csv`. `--out file.csv` writes a file.

## Good to know

- Each contact, company or signal that is returned uses one credit of your plan. Counting and empty answers are free.
- A search returns 25 records unless you use `--limit` or `--all`.
- When a limit is reached, the command waits and tries again, up to three times.

| Exit code | Meaning |
|---|---|
| 0 | It worked |
| 1 | FSOME returned an error |
| 2 | The command was not written correctly |
| 3 | The API key is missing or was refused |

[API documentation](https://fsome.com/api-docs) · [MCP server](https://fsome.com/platform/mcp) · support@fsome.com
