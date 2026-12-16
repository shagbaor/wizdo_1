import pytest

from database import DUPLICATE_IGNORE, Database
from links import FoundLink, normalize_url


def fl(url):
    return FoundLink(url, normalize_url(url))


@pytest.fixture
def db(tmp_path):
    d = Database(str(tmp_path / "t.db"))
    yield d
    d.close()


def test_numbers_increase_per_chat(db):
    r = db.record_message(1, 10, 5, [fl("https://a.com"), fl("https://b.com")])
    assert [x.number for x in r] == [1, 2]
    assert db.record_message(2, 10, 5, [fl("https://a.com")])[0].number == 1
    assert db.record_message(1, 11, 5, [fl("https://c.com")])[0].number == 3


def test_same_message_not_numbered_twice(db):
    assert db.record_message(1, 10, 5, [fl("https://a.com")]) is not None
    assert db.record_message(1, 10, 5, [fl("https://a.com")]) is None
    assert db.count(1) == 1


def test_ignore_duplicates(db):
    db.set_duplicate_mode(1, DUPLICATE_IGNORE)
    db.record_message(1, 10, 5, [fl("https://a.com")])
    r = db.record_message(1, 11, 5, [fl("http://www.a.com/"), fl("https://b.com")])
    assert [(x.number, x.is_new) for x in r] == [(1, False), (2, True)]


def test_search_get_reset_migrate(db):
    db.record_message(1, 10, 5, [fl("https://youtube.com/x"), fl("https://a.com")])
    assert [l.number for l in db.search(1, "youtube")] == [1]
    assert db.search(1, "%") == []
    assert db.get_link(1, 2).url == "https://a.com"
    db.migrate_chat(1, 99)
    assert db.count(99) == 2 and db.count(1) == 0
    assert db.reset(99) == 2
    assert db.record_message(99, 12, 5, [fl("https://z.com")])[0].number == 1
