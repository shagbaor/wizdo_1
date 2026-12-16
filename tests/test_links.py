from datetime import datetime

from telegram import Chat, Message, MessageEntity

from links import extract_links, normalize_url, split_message, strip_trailing_punctuation, validate_format


def make_message(text, entities=()):
    return Message(1, datetime.now(), Chat(1, "group"), text=text, entities=list(entities))


def test_finds_plain_links_in_order():
    msg = make_message("see https://a.com/x, and www.b.org.")
    assert [l.url for l in extract_links(msg)] == ["https://a.com/x", "www.b.org"]


def test_uses_hidden_text_links():
    text = "click here please"
    msg = make_message(text, [MessageEntity(MessageEntity.TEXT_LINK, 6, 4, url="https://hidden.io")])
    assert [l.url for l in extract_links(msg)] == ["https://hidden.io"]


def test_entity_offsets_with_emoji():
    text = "😀 https://x.com 🎉 https://y.com"
    # emoji are 2 UTF-16 units each
    msg = make_message(text, [MessageEntity(MessageEntity.URL, 3, 13), MessageEntity(MessageEntity.URL, 20, 13)])
    assert [l.url for l in extract_links(msg)] == ["https://x.com", "https://y.com"]


def test_brackets_and_punctuation():
    assert strip_trailing_punctuation("https://en.wikipedia.org/wiki/A_(b))") == "https://en.wikipedia.org/wiki/A_(b)"
    assert strip_trailing_punctuation("https://a.com!?") == "https://a.com"


def test_normalize():
    assert normalize_url("HTTP://www.Example.com/") == normalize_url("https://example.com")


def test_validate_format():
    assert validate_format("#{n} {url}") is None
    assert validate_format("{n}") is not None
    assert validate_format("{url} {bad}") is not None


def test_split_message():
    chunks = split_message(["a" * 30] * 10, limit=100)
    assert all(len(c) <= 100 for c in chunks)
    assert sum(c.count("a") for c in chunks) == 300
