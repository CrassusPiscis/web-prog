"use client";
import { useEffect, useRef, useState } from "react";

import styles from "./RagPage.module.css";

const stages = {
  idle: "Нет индекса",
  queued: "В очереди",
  cleaning: "Очищаем сообщения",
  splitting: "Сравниваем смысл фрагментов",
  merging: "Объединяем связанные сообщения",
  embedding: "Строим векторы",
  saving: "Сохраняем индекс",
  done: "Индекс готов",
  failed: "Индексация прервана",
};
const date = (value) =>
  new Date(value).toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" });
const examples = [
  "Сколько стоит журнальный столик?",
  "Какой пробег у ВАЗ 2114?",
  "Что отдают бесплатно?",
];

async function session() {
  const response = await fetch("/api/users/me", { cache: "no-store" });
  if (!response.ok)
    throw Error("Не удалось проверить вход. Обновите страницу.");
}
async function request(path, body) {
  await session();
  const response = await fetch("/realtime/rag/" + path, {
    method: "POST",
    body,
    signal: AbortSignal.timeout(340000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw Error(
      data?.error?.message || "Сервис недоступен. Повторите попытку.",
    );
  return data;
}

const time = (value) =>
  new Date(value).toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow",
  });
const append = (list, item) =>
  [...list.filter((m) => m.id !== item.id), item]
    .sort((a, b) => a.id - b.id)
    .slice(-100);
function Bubble({ author, when, mine, children, bot = false }) {
  return (
    <article
      className={[
        styles.bubble,
        mine ? styles.mine : "",
        bot ? styles.bot : "",
      ].join(" ")}
    >
      <header>
        <b>{author}</b>
        <time dateTime={when}>
          {date(when)} · {time(when)}
        </time>
      </header>
      {children}
    </article>
  );
}
function Answer({ turn, publicGroup, select }) {
  return (
    <>
      <Bubble author="Вы" when={turn.date} mine>
        {turn.reply && <small>К сообщению №{turn.reply}</small>}
        <p>{turn.question}</p>
      </Bubble>
      <Bubble author="Помощник" when={turn.date} bot>
        {turn.kind === "partial" && (
          <small>
            {turn.missing || "Часть сведений не указана в объявлениях"}
          </small>
        )}
        <p data-testid="rag-answer">{turn.answer}</p>
        {!!turn.sources.length && (
          <details>
            <summary>Источники · {turn.sources.length}</summary>
            {turn.sources.map((s, i) => (
              <div className={styles.source} key={i}>
                <b>{s.author}</b> · {date(s.date)} ·{" "}
                {publicGroup ? (
                  <a
                    href={"https://t.me/baraholka_vyazma_67/" + s.id}
                    target="_blank"
                    rel="noreferrer"
                  >
                    ID {s.id} ↗
                  </a>
                ) : (
                  "ID " + s.id
                )}
                {s.listing && (
                  <small>
                    {s.kind === "reply" ? "Ответ продавца" : "Продолжение"} к объявлению №{s.listing}
                  </small>
                )}
                <blockquote>{s.quote}</blockquote>
                <button
                  type="button"
                  className={styles.link}
                  onClick={() => select(s)}
                >
                  Уточнить по объявлению
                </button>
              </div>
            ))}
          </details>
        )}
      </Bubble>
    </>
  );
}

export default function RagPage() {
  const [job, setJob] = useState(null),
    [live, setLive] = useState(false);
  const [file, setFile] = useState(null),
    [uploading, setUploading] = useState(false);
  const [error, setError] = useState(""),
    [room, setRoom] = useState(false);
  const channel = useRef(null);
  const [typing, setTyping] = useState(null);
  const [posts, setPosts] = useState([]),
    [turns, setTurns] = useState([]),
    [history, setHistory] = useState([]);
  const [more, setMore] = useState(false),
    [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState(""),
    [question, setQuestion] = useState(""),
    [reply, setReply] = useState(null);
  const [pending, setPending] = useState(null),
    [posting, setPosting] = useState(false);
  const input = useRef(null),
    log = useRef(null),
    keepBottom = useRef(true);
  const active = job && !["idle", "done", "failed"].includes(job.stage);
  const index = job?.index,
    id = index?.id;
  const text = room ? draft : question;
  const blocked = room
    ? posting
    : !!pending || !index || active || uploading || loading;
  const setText = room ? setDraft : setQuestion;
  useEffect(() => {
    if (sessionStorage.getItem("rag.mode") === "room") setRoom(true);
  }, []);

  useEffect(() => {
    let stopped = false,
      socket,
      retry;
    async function connect() {
      try {
        await session();
        if (stopped) return;
        socket = new WebSocket(
          (location.protocol === "https:" ? "wss://" : "ws://") +
            location.host +
            "/realtime/rag/events",
        );
        socket.onopen = () => {
          if (!stopped) {
            channel.current = socket;
            setLive(true);
          }
        };
        socket.onmessage = (event) => {
          if (stopped) return;
          const msg = JSON.parse(event.data);
          if (msg.type === "room.typing") setTyping(msg.author);
          else if (msg.type === "room.history") setPosts(msg.items);
          else if (msg.type === "room.post")
            setPosts((prev) => append(prev, msg.item));
          else setJob(msg);
        };
        socket.onclose = offline;
      } catch {
        offline();
      }
    }
    function offline() {
      if (stopped) return;
      setLive(false);
      setTyping(null);
      Promise.all([request("status"), request("room")])
        .then(([status, items]) => {
          if (!stopped && socket?.readyState !== 1) {
            setJob(status);
            setPosts(items);
          }
        })
        .catch(() => {});
      retry = setTimeout(connect, 3500);
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socket?.close();
    };
  }, []);
  useEffect(() => {
    if (!live || !room) return;
    const ws = channel.current;
    function presence() {
      if (ws?.readyState === 1)
        ws.send(document.hidden ? "room.leave" : "room.enter");
    }
    presence();
    document.addEventListener("visibilitychange", presence);
    return () => {
      document.removeEventListener("visibilitychange", presence);
      if (ws?.readyState === 1) ws.send("room.leave");
    };
  }, [room, live]);
  useEffect(() => {
    let stopped = false;
    setTurns([]);
    setHistory([]);
    setReply(null);
    setMore(false);
    if (!id) return;
    setLoading(true);
    request("archive")
      .then((data) => {
        if (stopped) return;
        setHistory(data.items);
        setMore(data.more);
        setTurns(data.turns);
      })
      .catch((e) => {
        if (!stopped) setError(e.message);
      })
      .finally(() => {
        if (!stopped) setLoading(false);
      });
    return () => {
      stopped = true;
    };
  }, [id]);
  useEffect(() => {
    const el = log.current;
    if (keepBottom.current) el.scrollTop = el.scrollHeight;
  }, [
    room,
    room ? posts : turns,
    room ? null : pending,
    room ? null : history.at(-1)?.id,
    room ? null : reply,
  ]);
  useEffect(() => {
    function onResize() {
      const el = log.current;
      if (keepBottom.current) el.scrollTop = el.scrollHeight;
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  async function older() {
    const el = log.current;
    const height = el.scrollHeight;
    setLoading(true);
    try {
      const data = await request("archive?before=" + history[0].id);
      setHistory((prev) => [...data.items, ...prev]);
      setMore(data.more);
      requestAnimationFrame(() => {
        el.scrollTop += el.scrollHeight - height;
      });
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  async function upload(e, sample = false) {
    e.preventDefault();
    if ((!sample && !file) || active || uploading || pending) return;
    setError("");
    setUploading(true);
    try {
      if (!sample && file.size > 64 * 1024 * 1024)
        throw Error("Файл больше 64 МБ. Выберите меньший период выгрузки.");
      const body = sample ? JSON.stringify(await request("sample")) : file;
      const queued = await request("index", body);
      keepBottom.current = true;
      change(false);
      setJob((prev) => (prev?.id === queued.id ? prev : queued));
    } catch (e) {
      setError(e.message);
    } finally {
      setUploading(false);
    }
  }
  async function download() {
    try {
      const data = await request("sample");
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data)], { type: "application/json" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "vyazma.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) {
      setError(e.message);
    }
  }
  function select(item) {
    setReply(item);
    input.current.focus();
  }
  async function send(e) {
    e.preventDefault();
    const body = text.trim();
    if (blocked || !body) return;
    setError("");
    keepBottom.current = true;
    if (room) setPosting(true);
    else setPending({ text: body, date: new Date().toISOString() });
    setText("");
    try {
      if (room) {
        const post = await request("post", body);
        setPosts((prev) => append(prev, post));
      } else {
        const turn = await request(
          reply ? "ask?reply=" + reply.id : "ask",
          body,
        );
        setTurns((prev) => [...prev, turn].slice(-40));
        setReply(null);
      }
    } catch (e) {
      setError(e.message);
      setText(body);
    } finally {
      if (room) setPosting(false);
      else setPending(null);
      input.current?.focus();
    }
  }
  function change(next) {
    keepBottom.current = true;
    sessionStorage.setItem("rag.mode", next ? "room" : "private");
    setRoom(next);
    setError("");
  }
  return (
    <section className={styles.page} data-chat="">
      <div className={styles.heading}>
        <h1>Барахолка Вязьмы</h1>
        <small className={live ? styles.online : ""}>
          {live ? "В сети" : "Подключение…"}
        </small>
      </div>
      <div className={styles.layout}>
        <aside className={styles.side}>
          <div className={styles.tabs}>
            <button aria-pressed={!room} onClick={() => change(false)}>
              <span className={styles.icon}>✦</span>
              <span>
                Помощник<small>По архиву Telegram</small>
              </span>
            </button>
            <button aria-pressed={room} onClick={() => change(true)}>
              <span className={styles.icon}>#</span>
              <span>
                Общий чат<small>Люди и ИИ</small>
              </span>
            </button>
          </div>
          <details className={styles.import} open={!index && !room}>
            <summary>
              {index ? "Управление архивом" : "Загрузить объявления"}
            </summary>
            {index && (
              <p>
                <b>{index.chat}</b>
                <br />
                {date(index.from)} — {date(index.to)}
                <br />
                Записей в файле · {index.records}
                <br />В поиске · {index.messages}
                <br />
                Фрагментов · {index.chunks}
                <br />
                {index.embeddingModel} · {index.chatModel}
                {index.splitter && (
                  <small>
                    <br />
                    Чанков до и после · {index.baselineChunks} → {index.chunks}
                    <br />
                    Смысловых границ · {index.boundaries} · Объединений · {index.merged}
                  </small>
                )}
              </p>
            )}
            {!index && (
              <button
                type="button"
                onClick={(e) => upload(e, true)}
                disabled={!job || uploading || active}
              >
                Взять пример из Вязьмы
              </button>
            )}
            <button type="button" className={styles.link} onClick={download}>
              Скачать пример JSON
            </button>
            <form onSubmit={upload}>
              <label>
                Свой JSON · до 64 МБ
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={(e) => setFile(e.target.files[0])}
                />
              </label>
              {index && (
                <small>
                  После обновления старый архив и личный диалог будут заменены.
                </small>
              )}
              <button
                disabled={
                  !job || !file || uploading || active || !!pending || loading
                }
              >
                {uploading
                  ? "Загрузка…"
                  : index
                    ? "Обновить индекс"
                    : "Создать индекс"}
              </button>
            </form>
            <details>
              <summary>Как получить JSON?</summary>
              <p>
                В Telegram Desktop откройте меню группы → «Экспорт истории чата»
                → JSON без медиа. Выберите result.json.
              </p>
              <p>
                Если пункта нет, запустите в проекте
                scripts/telegram-export.cmd. Для входа понадобятся{" "}
                <a
                  href="https://my.telegram.org/apps"
                  target="_blank"
                  rel="noreferrer"
                >
                  данные приложения Telegram
                </a>
                . Файл появится в tmp/lab7/telegram-api.json.
              </p>
            </details>
          </details>
          <div
            role="status"
            data-stage={job?.stage}
            className={styles.progress}
          >
            {index && !active && !job.error ? (
              <>
                В поиске · {index.messages}
                <br />
                {date(index.from)} — {date(index.to)}
              </>
            ) : job ? (
              stages[job.stage]
            ) : (
              "Проверяем архив…"
            )}
            {job?.id && (
              <>
                {!active && (
                  <details>
                    <summary>Задача индексации</summary>
                    <small>{job.id}</small>
                    <small>
                      {job.processed} из {job.total} фрагментов
                    </small>
                  </details>
                )}
                {active && (
                  <>
                    <progress
                      aria-label="Обработано фрагментов"
                      max={job.total || 1}
                      value={job.total ? job.processed : undefined}
                    />
                    {job.processed} из {job.total} фрагментов
                    <small>Задача {job.id}</small>
                  </>
                )}
              </>
            )}
            {job?.error && (
              <p className={styles.error}>
                {job.error} При повторной загрузке файла готовые векторы будут
                использованы снова.
              </p>
            )}
          </div>
        </aside>

        <div className={styles.chat}>
          <header className={styles.title}>
            <b>
              {room ? "Общий чат" : index?.chat || "Помощник по объявлениям"}
            </b>
            {room && (
              <small>
                Лера, Макс и Соня — ИИ. Чат виден всем на сайте. В Telegram ничего не отправляется.
              </small>
            )}
          </header>
          <div
            className={styles.log}
            ref={log}
            role="log"
            aria-label={
              room ? "Переписка участников" : "Объявления и личный диалог"
            }
            onScroll={(e) => {
              const el = e.currentTarget;
              keepBottom.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 70;
            }}
          >
            {room ? (
              <>
                {!posts.length && (
                  <p className={styles.empty}>
                    Напиши «Всем привет!» или спроси, что продавали в Вязьме.
                  </p>
                )}
                {posts.map((m, i) => (
                  <Bubble
                    key={m.id}
                    mine={!!m.mine}
                    author={
                      m.mine ? (
                        "Вы"
                      ) : (
                        <>
                          {m.author}
                          {m.bot && <span className={styles.ai}>ИИ</span>}
                        </>
                      )
                    }
                    when={m.date}
                    bot={m.bot}
                  >
                    {m.replyTo && m.replyTo.id !== posts[i - 1]?.id && (
                      <div className={styles.quoted}>
                        <b>{m.replyTo.author}</b> {m.replyTo.text}
                      </div>
                    )}
                    <p>{m.text}</p>
                    {m.source && (
                      <details>
                        <summary>
                          Объявление №{m.source.id} · {date(m.source.date)}
                        </summary>
                        <div className={styles.source}>
                          <blockquote>{m.source.quote}</blockquote>
                          <a
                            href={
                              "https://t.me/baraholka_vyazma_67/" + m.source.id
                            }
                            target="_blank"
                            rel="noreferrer"
                          >
                            Открыть в Telegram ↗
                          </a>
                        </div>
                      </details>
                    )}
                  </Bubble>
                ))}
              </>
            ) : (
              <>
                {!index && (
                  <div className={styles.empty}>
                    {active
                      ? "Готовим объявления для поиска…"
                      : "Загрузите свой JSON или нажмите «Взять пример из Вязьмы»."}
                  </div>
                )}
                {more && (
                  <button
                    type="button"
                    className={styles.older}
                    onClick={older}
                    disabled={loading || active}
                  >
                    Показать предыдущие сообщения
                  </button>
                )}
                {history.map((m) => (
                  <Bubble key={m.id} author={m.author} when={m.date}>
                    <p>{m.text}</p>
                    <button
                      type="button"
                      className={styles.link}
                      disabled={!!pending || active}
                      onClick={() => select(m)}
                    >
                      Спросить об этом
                    </button>
                  </Bubble>
                ))}
                {index && (
                  <div className={styles.divider}>
                    Личный диалог с помощником
                  </div>
                )}
                {index && !turns.length && !pending && (
                  <div className={styles.hint}>
                    Задайте вопрос по всему архиву или выберите объявление выше.
                    {index.publicGroup && (
                      <div className={styles.examples}>
                        {examples.map((q) => (
                          <button
                            type="button"
                            key={q}
                            onClick={() => {
                              setReply(null);
                              setQuestion(q);
                              input.current.focus();
                            }}
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {turns.map((turn, i) => (
                  <Answer
                    turn={turn}
                    key={turn.date + i}
                    publicGroup={index?.publicGroup}
                    select={select}
                  />
                ))}
                {pending && (
                  <>
                    <Bubble author="Вы" when={pending.date} mine>
                      <p>{pending.text}</p>
                    </Bubble>
                    <span role="status" className={styles.hint}>
                      Помощник ищет ответ…
                    </span>
                  </>
                )}
              </>
            )}
          </div>
          {room && (
            <div className={styles.typing} role="status">
              {typing
                ? typing + " · ИИ печатает…"
                : "Ответы ИИ по публичному архиву Вязьмы"}
            </div>
          )}
          {error && (
            <div className={styles.error} role="alert">
              {error}
            </div>
          )}
          {!room && reply && (
            <div className={styles.reply}>
              <span>
                <b>
                  {reply.author} · №{reply.id}
                </b>
                <br />
                {reply.text || reply.quote}
              </span>
              <button
                aria-label="Отменить выбор"
                type="button"
                className={styles.link}
                onClick={() => setReply(null)}
              >
                ×
              </button>
            </div>
          )}
          <form className={styles.compose} onSubmit={send}>
            <textarea
              id="question"
              aria-label={room ? "Сообщение для всех" : "Вопрос помощнику"}
              placeholder={
                room
                  ? "Написать всем…"
                  : reply
                    ? "Спросить про это объявление…"
                    : "Спросить помощника…"
              }
              rows="2"
              maxLength={600}
              value={text}
              readOnly={room ? posting : !!pending}
              ref={input}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  e.currentTarget.form.requestSubmit();
                }
              }}
            />
            <button
              type="submit"
              disabled={blocked || !text.trim()}
              aria-label={room ? "Отправить всем" : "Спросить помощника"}
            >
              <svg
                aria-hidden="true"
                width="21"
                height="21"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
              >
                <path d="M3 3l18 9-18 9 3-9zM6 12h15" />
              </svg>
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
