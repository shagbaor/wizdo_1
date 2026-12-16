"""Telegram bot that numbers every link posted in a chat.

When someone posts a link, the bot replies with it numbered (e.g. "#12 https://...").
Numbers are kept per chat in a SQLite database, so they survive restarts.
"""

import logging
import os

from dotenv import load_dotenv
from telegram import ChatMember, Update
from telegram.constants import ChatType
from telegram.error import TelegramError
from telegram.ext import (
    Application,
    CommandHandler,
    ContextTypes,
    MessageHandler,
    filters,
)

from database import DUPLICATE_IGNORE, DUPLICATE_MODES, DUPLICATE_NEW, Database
from links import (
    FORMAT_PRESETS,
    extract_links,
    format_link,
    split_message,
    validate_format,
)

load_dotenv()

logging.basicConfig(
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
    level=logging.INFO,
)
# httpx logs every polling request at INFO; keep the output readable.
logging.getLogger("httpx").setLevel(logging.WARNING)
logger = logging.getLogger(__name__)

DEFAULT_LAST = 10
MAX_LAST = 50

HELP_TEXT = (
    "I number every link posted in this chat.\n\n"
    "Anyone:\n"
    "/last [n] - show the last n links (default 10)\n"
    "/get <number> - show link by its number\n"
    "/search <word> - find links containing a word\n"
    "/count - how many links are saved\n"
    "/settings - show this chat's settings\n\n"
    "Admins only:\n"
    "/setformat <hash|number|link|custom> - how numbered links look.\n"
    "    Custom example: /setformat Link {n} -> {url}\n"
    "/duplicates <new|ignore> - give repeated links a new number, or reuse the old one\n"
    "/deleteoriginal <on|off> - delete the original message after numbering\n"
    "    (I need the 'Delete messages' admin right)\n"
    "/reset confirm - delete all saved links and restart at #1"
)


def db(context: ContextTypes.DEFAULT_TYPE) -> Database:
    return context.bot_data["db"]


async def is_admin(update: Update, context: ContextTypes.DEFAULT_TYPE) -> bool:
    """In private chats the user is always in charge; in groups they must be an admin."""
    chat = update.effective_chat
    user = update.effective_user
    if chat.type == ChatType.PRIVATE:
        return True
    if user is None:
        return False
    # Messages sent "as the group" by an anonymous admin come from GroupAnonymousBot.
    if update.effective_message and update.effective_message.sender_chat == chat:
        return True
    try:
        member = await context.bot.get_chat_member(chat.id, user.id)
    except TelegramError:
        logger.warning("Could not check admin status in chat %s", chat.id)
        return False
    return member.status in (ChatMember.ADMINISTRATOR, ChatMember.OWNER)


async def require_admin(update: Update, context: ContextTypes.DEFAULT_TYPE) -> bool:
    if await is_admin(update, context):
        return True
    await update.effective_message.reply_text("Only group admins can change settings.")
    return False


# ----- link handling -------------------------------------------------------


async def handle_links(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    message = update.effective_message
    chat = update.effective_chat
    found = extract_links(message)
    if not found:
        return

    sender = update.effective_user
    recorded = db(context).record_message(
        chat.id, message.message_id, sender.id if sender else None, found
    )
    if recorded is None:
        return  # already handled this message (e.g. update delivered twice)

    settings = db(context).get_settings(chat.id)
    lines = [
        format_link(settings.format, link.number, link.url)
        + ("" if link.is_new else " (already posted)")
        for link in recorded
    ]

    deleted = False
    if settings.delete_original and chat.type != ChatType.PRIVATE:
        try:
            deleted = await message.delete()
        except TelegramError as exc:
            logger.warning("Could not delete message in chat %s: %s", chat.id, exc)

    if deleted:
        # The original is gone, so say who posted the links.
        if sender:
            name = sender.full_name
        elif message.sender_chat:
            name = message.sender_chat.title
        else:
            name = "Someone"
        lines.insert(0, f"From {name}:")
        thread_id = message.message_thread_id if message.is_topic_message else None
        for chunk in split_message(lines):
            await context.bot.send_message(
                chat.id, chunk, message_thread_id=thread_id, disable_web_page_preview=True
            )
    else:
        for chunk in split_message(lines):
            await message.reply_text(chunk, disable_web_page_preview=True)


async def handle_migration(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """A group upgraded to a supergroup gets a new ID; carry its links over."""
    message = update.effective_message
    if message.migrate_to_chat_id:
        db(context).migrate_chat(message.chat.id, message.migrate_to_chat_id)
        logger.info("Migrated chat %s -> %s", message.chat.id, message.migrate_to_chat_id)


# ----- commands for everyone -----------------------------------------------


async def start(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    await update.effective_message.reply_text(
        "Hi! Add me to a group and I'll number every link posted there.\n"
        "You can also send links here to try it.\n\n" + HELP_TEXT
    )


async def help_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    await update.effective_message.reply_text(HELP_TEXT)


def _format_stored(links, template: str) -> list[str]:
    return [format_link(template, link.number, link.url) for link in links]


async def last_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    chat_id = update.effective_chat.id
    limit = DEFAULT_LAST
    if context.args:
        try:
            limit = max(1, min(MAX_LAST, int(context.args[0])))
        except ValueError:
            await update.effective_message.reply_text("Usage: /last [number]")
            return
    links = db(context).last_links(chat_id, limit)
    if not links:
        await update.effective_message.reply_text("No links saved yet.")
        return
    template = db(context).get_settings(chat_id).format
    for chunk in split_message(_format_stored(links, template)):
        await update.effective_message.reply_text(chunk, disable_web_page_preview=True)


async def get_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    chat_id = update.effective_chat.id
    try:
        number = int(context.args[0].lstrip("#"))
    except (IndexError, ValueError):
        await update.effective_message.reply_text("Usage: /get <number>, e.g. /get 12")
        return
    link = db(context).get_link(chat_id, number)
    if link is None:
        await update.effective_message.reply_text(f"There is no link #{number}.")
        return
    template = db(context).get_settings(chat_id).format
    await update.effective_message.reply_text(
        f"{format_link(template, link.number, link.url)}\nPosted {link.created_at[:10]}"
    )


async def search_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    chat_id = update.effective_chat.id
    keyword = " ".join(context.args).strip()
    if not keyword:
        await update.effective_message.reply_text("Usage: /search <word>, e.g. /search youtube")
        return
    links = db(context).search(chat_id, keyword)
    if not links:
        await update.effective_message.reply_text(f"No links contain \"{keyword}\".")
        return
    template = db(context).get_settings(chat_id).format
    for chunk in split_message(_format_stored(links, template)):
        await update.effective_message.reply_text(chunk, disable_web_page_preview=True)


async def count_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    chat_id = update.effective_chat.id
    count = db(context).count(chat_id)
    last = db(context).last_number(chat_id)
    text = f"{count} link(s) saved."
    if last:
        text += f" The next link will be #{last + 1}."
    await update.effective_message.reply_text(text)


async def settings_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    s = db(context).get_settings(update.effective_chat.id)
    duplicates = "reuse the old number" if s.duplicate_mode == DUPLICATE_IGNORE else "give a new number"
    await update.effective_message.reply_text(
        f"Format: {s.format}\n"
        f"Example: {format_link(s.format, 1, 'https://example.com')}\n"
        f"Repeated links: {duplicates}\n"
        f"Delete original message: {'on' if s.delete_original else 'off'}"
    )


# ----- admin commands ------------------------------------------------------


async def setformat_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not await require_admin(update, context):
        return
    text = update.effective_message.text or ""
    # Keep the user's spacing: take everything after the command itself.
    parts = text.split(maxsplit=1)
    template = parts[1].strip() if len(parts) > 1 else ""
    if not template:
        presets = "\n".join(f"{name}: {fmt}" for name, fmt in FORMAT_PRESETS.items())
        await update.effective_message.reply_text(
            "Usage: /setformat <preset or custom format>\n\nPresets:\n" + presets +
            "\n\nCustom formats use {n} for the number and {url} for the link."
        )
        return
    template = FORMAT_PRESETS.get(template.lower(), template)
    error = validate_format(template)
    if error:
        await update.effective_message.reply_text(error)
        return
    db(context).set_format(update.effective_chat.id, template)
    await update.effective_message.reply_text(
        f"Format saved. Example: {format_link(template, 1, 'https://example.com')}",
        disable_web_page_preview=True,
    )


async def duplicates_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not await require_admin(update, context):
        return
    mode = context.args[0].lower() if context.args else ""
    if mode not in DUPLICATE_MODES:
        await update.effective_message.reply_text(
            "Usage: /duplicates new  (repeated links get a new number)\n"
            "   or: /duplicates ignore  (repeated links keep their first number)"
        )
        return
    db(context).set_duplicate_mode(update.effective_chat.id, mode)
    what = "get a new number" if mode == DUPLICATE_NEW else "keep their first number"
    await update.effective_message.reply_text(f"Repeated links will now {what}.")


async def deleteoriginal_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not await require_admin(update, context):
        return
    choice = context.args[0].lower() if context.args else ""
    if choice not in ("on", "off"):
        await update.effective_message.reply_text("Usage: /deleteoriginal on  or  /deleteoriginal off")
        return
    enabled = choice == "on"
    db(context).set_delete_original(update.effective_chat.id, enabled)
    text = f"Delete original message: {choice}."
    if enabled and update.effective_chat.type != ChatType.PRIVATE:
        text += "\nMake sure I'm an admin with the 'Delete messages' right, or this won't work."
    await update.effective_message.reply_text(text)


async def reset_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not await require_admin(update, context):
        return
    if not context.args or context.args[0].lower() != "confirm":
        await update.effective_message.reply_text(
            "This deletes every saved link in this chat and restarts numbering at #1.\n"
            "To go ahead, send: /reset confirm"
        )
        return
    removed = db(context).reset(update.effective_chat.id)
    await update.effective_message.reply_text(f"Deleted {removed} link(s). Numbering restarts at #1.")


async def error_handler(update: object, context: ContextTypes.DEFAULT_TYPE) -> None:
    logger.error("Error while handling an update", exc_info=context.error)


def register_handlers(app: Application) -> None:
    commands = {
        "start": start,
        "help": help_command,
        "last": last_command,
        "get": get_command,
        "search": search_command,
        "count": count_command,
        "settings": settings_command,
        "setformat": setformat_command,
        "duplicates": duplicates_command,
        "deleteoriginal": deleteoriginal_command,
        "reset": reset_command,
    }
    for name, callback in commands.items():
        app.add_handler(CommandHandler(name, callback))

    app.add_handler(MessageHandler(filters.StatusUpdate.MIGRATE, handle_migration))
    # New messages only (not edits), with text or a media caption, that aren't commands.
    app.add_handler(
        MessageHandler(
            filters.UpdateType.MESSAGE & (filters.TEXT | filters.CAPTION) & ~filters.COMMAND,
            handle_links,
        )
    )
    app.add_error_handler(error_handler)


def main() -> None:
    token = os.getenv("TELEGRAM_BOT_TOKEN")
    if not token:
        raise SystemExit(
            "TELEGRAM_BOT_TOKEN is not set. Copy .env.example to .env and add your token."
        )

    database = Database(os.getenv("DATABASE_PATH", "data/links.db"))
    if not database.integrity_ok():
        raise SystemExit("The database file failed its integrity check; restore it from a backup.")

    app = Application.builder().token(token).build()
    app.bot_data["db"] = database
    register_handlers(app)

    logger.info("Bot is running. Press Ctrl+C to stop.")
    try:
        app.run_polling(allowed_updates=Update.ALL_TYPES)
    finally:
        database.close()


if __name__ == "__main__":
    main()
