"""Run the real handlers against fake Telegram updates (no network)."""

from datetime import datetime

import pytest
from telegram import Chat, ChatMemberMember, ChatMemberOwner, Message, MessageEntity, Update, User
from telegram.ext import Application, ExtBot

import bot
from database import Database

USER = User(5, "Ann", False)


class FakeBot(ExtBot):
    """Records what the bot would send instead of calling Telegram."""

    def __init__(self):
        super().__init__("123:TEST")
        self._unfreeze()
        self.sent: list[str] = []
        self.deleted: list[int] = []
        self.member_status = ChatMemberMember(USER)
        self._bot_user = User(999, "Test", True, username="testbot")

    async def get_me(self, *args, **kwargs):
        return self._bot_user

    async def send_message(self, chat_id, text, *args, **kwargs):
        self.sent.append(text)

    async def delete_message(self, chat_id, message_id, *args, **kwargs):
        self.deleted.append(message_id)
        return True

    async def get_chat_member(self, *args, **kwargs):
        return self.member_status


@pytest.fixture
async def app(tmp_path):
    application = Application.builder().bot(FakeBot()).build()
    application.bot_data["db"] = Database(str(tmp_path / "t.db"))
    bot.register_handlers(application)
    await application.initialize()
    yield application
    await application.shutdown()
    application.bot_data["db"].close()


_id = iter(range(1, 10_000))


async def send(app, text, chat_type="group"):
    chat = Chat(-100, chat_type)
    msg = Message(next(_id), datetime.now(), chat, from_user=USER, text=text)
    if text.startswith("/"):
        msg = Message(msg.message_id, msg.date, chat, from_user=USER, text=text,
                      entities=[MessageEntity(MessageEntity.BOT_COMMAND, 0, len(text.split()[0]))])
    msg.set_bot(app.bot)
    app.bot.sent.clear()
    await app.process_update(Update(next(_id), message=msg))
    return list(app.bot.sent)


async def test_numbers_links(app):
    assert await send(app, "hi https://a.com and https://b.com") == ["#1 https://a.com\n#2 https://b.com"]
    assert await send(app, "no links here") == []
    assert await send(app, "again https://c.com") == ["#3 https://c.com"]


async def test_commands(app):
    await send(app, "https://youtube.com/watch https://a.com")
    assert await send(app, "/last") == ["#1 https://youtube.com/watch\n#2 https://a.com"]
    date = app.bot_data["db"].get_link(-100, 2).created_at[:10]
    assert await send(app, "/get 2") == [f"#2 https://a.com\nPosted {date}"]
    assert await send(app, "/search youtube") == ["#1 https://youtube.com/watch"]
    assert (await send(app, "/count"))[0].startswith("2 link(s) saved")


async def test_settings_need_admin(app):
    assert await send(app, "/setformat number") == ["Only group admins can change settings."]
    app.bot.member_status = ChatMemberOwner(USER, False)
    assert (await send(app, "/setformat number"))[0].startswith("Format saved")
    assert await send(app, "https://a.com") == ["1. https://a.com"]
    assert (await send(app, "/reset"))[0].startswith("This deletes")
    assert await send(app, "/reset confirm") == ["Deleted 1 link(s). Numbering restarts at #1."]


async def test_delete_original(app):
    app.bot.member_status = ChatMemberOwner(USER, False)
    await send(app, "/deleteoriginal on")
    assert await send(app, "https://a.com") == ["From Ann:\n#1 https://a.com"]
    assert app.bot.deleted
