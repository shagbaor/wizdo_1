# wizdo_1 — Telegram link-numbering bot

A Telegram bot that numbers every link posted in a chat (`#1 https://…`,
`#2 https://…`) and lets you look links up later. Written in Python with
[python-telegram-bot](https://python-telegram-bot.org/).

## Setup

1. **Create a bot**: open Telegram, message [@BotFather](https://t.me/BotFather),
   send `/newbot`, and follow the prompts. BotFather gives you a token.
2. **Install dependencies** (Python 3.10+):
   ```bash
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   ```
3. **Add your token**:
   ```bash
   cp .env.example .env
   # then edit .env and paste your token
   ```
4. **Run it**:
   ```bash
   python bot.py
   ```
   Open your bot in Telegram and send `/start`.

## Using it in a group

1. Add the bot to your group.
2. **Let it see messages.** Bots in groups normally only see commands. Either
   make the bot a group admin, or in @BotFather send `/setprivacy`, pick your
   bot, and choose **Disable** (then remove and re-add the bot to the group).
3. For `/deleteoriginal on`, the bot must be an admin with the
   **Delete messages** right.

## Commands

Anyone:

- `/last [n]` — show the last n links (default 10, max 50)
- `/get <number>` — show one link by number
- `/search <word>` — find links containing a word
- `/count` — how many links are saved
- `/settings` — show this chat's settings

Group admins only (anyone in a private chat):

- `/setformat <hash|number|link|custom>` — how numbered links look; custom
  formats use `{n}` and `{url}`, e.g. `/setformat Link {n} -> {url}`
- `/duplicates <new|ignore>` — repeated links get a new number, or keep their first one
- `/deleteoriginal <on|off>` — delete the original message after reposting its links
- `/reset confirm` — delete all saved links and restart at #1

Links are numbered separately for each chat and stored in SQLite
(`data/links.db` by default; set `DATABASE_PATH` to change it). Back that file
up if the numbers matter to you.

## Running the tests

```bash
pip install -r requirements-dev.txt
python -m pytest
```

The tests use a fake bot, so they need no token or internet connection.

Keep `.env` private: anyone with the token can control your bot.
