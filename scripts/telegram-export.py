"""Export the history visible to the signed-in user. No session file on disk."""
import argparse
import asyncio
import json
from getpass import getpass
from pathlib import Path

from telethon import TelegramClient, utils
from telethon.sessions import MemorySession

GROUP = "baraholka_vyazma_67"
TARGET = Path(__file__).resolve().parents[1] / "tmp/lab7/telegram-api.json"


async def download(client, group, target, limit=None):
    records = []
    async for msg in client.iter_messages(group, limit=limit, wait_time=1):
        if msg.action or not msg.date:
            continue
        author = (utils.get_display_name(msg.sender) if msg.sender else "") or msg.post_author
        records.append({
            "id": msg.id, "type": "message", "date": msg.date.isoformat(),
            "from": author or str(msg.sender_id or "Автор не указан"),
            "from_id": msg.sender_id, "reply_to_message_id": msg.reply_to_msg_id,
            "text": msg.raw_text or "",
        })
        if len(records) % 500 == 0:
            print("Получено сообщений", len(records), flush=True)
    if not records:
        raise RuntimeError("Нет доступных сообщений. Предыдущий файл сохранён.")
    records.reverse()
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".json.part")
    try:
        with tmp.open("w", encoding="utf-8") as out:
            json.dump({"name": group.title, "username": group.username,
                       "method": "Telegram API", "messages": records}, out, ensure_ascii=False)
        tmp.replace(target)
    finally:
        tmp.unlink(missing_ok=True)
    print("Сохранено сообщений", len(records), "\n", target)
    if target.stat().st_size > 64 * 1024 * 1024:
        print("Файл больше 64 МБ. Для сайта повторите с --limit и меньшим числом сообщений.")


async def export(limit):
    print("Откройте https://my.telegram.org/apps и возьмите api_id и api_hash своего приложения.")
    print("Вводите данные только здесь. Сеанс хранится в памяти до завершения скрипта.")
    api_id = int(input("Telegram API ID: ").strip())
    api_hash = getpass("Telegram API hash: ").strip()
    async with TelegramClient(MemorySession(), api_id, api_hash) as client:
        group = await client.get_entity(GROUP)
        await download(client, group, TARGET, limit)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, help="Скачать только N последних сообщений")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("--limit должен быть положительным")
    asyncio.run(export(args.limit))

