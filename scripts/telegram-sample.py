"""Collect a bounded sample of public Telegram post widgets, without login."""
import json, time, sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.request import urlopen
from urllib.error import HTTPError

CHAT = 'baraholka_vyazma_67'

class Post(HTMLParser):
    def __init__(self):
        super().__init__()
        self.fields = {'author': '', 'text': ''}
        self.stack = []
        self.post = self.date = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        classes = a.get('class', '').split()
        if 'data-post' in a:
            self.post = a['data-post']
        if tag == 'time' and 'datetime' in a:
            self.date = a['datetime']
        if tag == 'br':
            self.handle_data('\n')
        if tag in ('span','div','a'):
            key = 'author' if 'tgme_widget_message_author_name' in classes else 'text' if 'tgme_widget_message_text' in classes else None
            self.stack.append((tag, key))

    def handle_endtag(self, tag):
        if self.stack and self.stack[-1][0] == tag:
            self.stack.pop()

    def handle_data(self, data):
        for _, key in reversed(self.stack):
            if key:
                self.fields[key] += data
                return

if __name__ == '__main__':
    first, last = map(int, sys.argv[1:3])
    if not 0 < first <= last < first + 500:
        raise SystemExit('Specify a positive ID range of up to 500 public posts')
    out = Path(sys.argv[3])
    out.parent.mkdir(parents=True, exist_ok=True)
    records = []
    failed = []
    for i in range(first, last+1):
        try:
            parser = Post()
            with urlopen(f'https://t.me/{CHAT}/{i}?embed=1',timeout=12) as r:
                parser.feed(r.read().decode())
            if parser.post == f'{CHAT}/{i}' and parser.date:
                records.append(dict(id=i, type='message', date=parser.date,
                    text=parser.fields['text'].strip(), **{'from':parser.fields['author'].strip() or None}))
        except HTTPError as e:
            if e.code == 429:
                raise SystemExit('Rate limit, retry later')
            failed.append(i)
        except OSError:
            failed.append(i)
        if i % 20 == 0 or i == last:
            out.write_text(json.dumps(dict(name='ВЯЗЬМА БАРАХОЛКА', username=CHAT, method='public widgets',
                requested=[first,last], failed=failed, messages=records),ensure_ascii=False),encoding='utf-8')
            print(i, len(records), 'posts,',len(failed),'request errors',flush=True)
        time.sleep(0.35)
