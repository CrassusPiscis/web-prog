"use client";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../../auth/useAuth";
import { request } from "../../../api/client";
import styles from "./rag.module.css";

const stages = {
  queued: "В очереди",
  cleaning: "Очистка и разбиение",
  embedding: "Расчёт эмбеддингов",
  saving: "Сохранение",
  done: "Индекс готов",
  failed: "Ошибка индексации",
};

export default function RagPage() {
  const { user } = useAuth();
  const latest = useRef(new Map());
  const [stats, setStats] = useState(null);
  const [job, setJob] = useState(null);
  const [online, setOnline] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [uploadError, setUploadError] = useState("");
  useEffect(() => {
    let socket,
      timer,
      disposed = false;
    const connect = () => {
      socket = new WebSocket(
        (location.protocol === "https:" ? "wss://" : "ws://") +
          location.host +
          "/realtime/rag/events",
      );
      socket.onmessage = (event) => {
        const data = JSON.parse(event.data);
        setOnline(true);
        setStats(data.stats);
        if (data.job) {
          latest.current.set(data.job.id, data.job);
          if (latest.current.size > 24)
            latest.current.delete(latest.current.keys().next().value);
        }
        if (!data.job) {
          latest.current.clear();
          const id = sessionStorage.getItem("ragJob");
          setJob(
            id
              ? {
                  id,
                  stage: "failed",
                  total: 0,
                  processed: 0,
                  error: "Задача прервана или её статус больше не хранится.",
                }
              : null,
          );
        } else {
          const selected = sessionStorage.getItem("ragJob");
          if (selected === data.job.id || !selected) setJob(data.job);
        }
      };
      socket.onclose = () => {
        if (disposed) return;
        setOnline(false);
        timer = setTimeout(connect, 4000);
      };
    };
    connect();
    return () => {
      disposed = true;
      clearTimeout(timer);
      socket.close();
    };
  }, []);
  async function upload(event) {
    event.preventDefault();
    const file = event.currentTarget.elements.exportFile.files[0];
    setUploadError("");
    if (file.size > 64 * 1024 * 1024)
      return setUploadError("Выберите JSON до 64 МиБ");
    setUploading(true);
    try {
      const response = await fetch("/realtime/rag/index", {
        method: "POST",
        body: file,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error.message);
      sessionStorage.setItem("ragJob", data.id);
      setJob(latest.current.get(data.id) || data);
      setResult(null);
    } catch (e) {
      setUploadError(e.message);
    } finally {
      setUploading(false);
    }
  }
  async function ask(event) {
    event.preventDefault();
    const question = event.currentTarget.elements.question.value.trim();
    if (!question) return;
    setLoading(true);
    setError("");
    setResult(null);
    try {
      setResult({
        ...(await request("/realtime/rag/ask", {
          method: "POST",
          body: { question },
        })),
        question,
      });
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  const running = job && !["failed", "done"].includes(job.stage);
  return (
    <div className={styles.page}>
      <h1>Вязьма Барахолка</h1>
      <p>
        {stats ? (
          <>
            Индекс «{stats.name}» · {stats.from.slice(0, 10)} —{" "}
            {stats.to.slice(0, 10)} · {stats.messages} сообщений ·{" "}
            {stats.chunks} фрагментов
          </>
        ) : online ? (
          "Индекс пока пуст. Для загрузки нужен администратор."
        ) : (
          "Подключение к индексу…"
        )}
      </p>
      <div className="transfer-grid">
        <div>
          <form className="rtc-card" onSubmit={ask}>
            <label htmlFor="question">Что найти в объявлениях?</label>
            <textarea
              name="question"
              id="question"
              required
              maxLength={600}
              rows={3}
              placeholder="Например, сколько стоит настольная лампа и где её забрать?"
            />
            <button disabled={!stats || loading}>
              {loading ? "Ищем в переписке…" : "Задать вопрос"}
            </button>
            {error && <p role="alert">{error}</p>}
          </form>
          {result && (
            <section className="rtc-card" aria-live="polite">
              <h2>{result.question}</h2>
              <p>{result.answer}</p>
              {result.missing && (
                <p>
                  <strong>Не хватает данных</strong> · {result.missing}
                </p>
              )}
              {result.sources.length > 0 && <h3>Сообщения-источники</h3>}
              {result.sources.map((s) => (
                <blockquote key={s.id}>
                  {s.quote}
                  <footer>
                    {s.author} · {s.date.replace("T", " ")} · ID {s.id}
                  </footer>
                </blockquote>
              ))}
            </section>
          )}
        </div>
        <aside className="rtc-card">
          <h2>{user.role === "ADMIN" ? "Индексация" : "О поиске"}</h2>
          <p>
            {online
              ? "WebSocket подключён"
              : "Нет связи с WebSocket. Повторное подключение… Если сессия истекла, обновите страницу."}
          </p>
          {user.role === "ADMIN" && (
            <form onSubmit={upload}>
              <label htmlFor="exportFile">
                Экспорт одного чата Telegram · JSON до 64 МиБ
              </label>
              <input
                required
                type="file"
                name="exportFile"
                id="exportFile"
                accept=".json"
              />
              <p>
                После успешной обработки новый индекс заменит предыдущий для
                всех пользователей.
              </p>
              <button
                className="secondary"
                disabled={!online || uploading || running}
              >
                {uploading ? "Загрузка…" : "Запустить индексацию"}
              </button>
              {uploadError && <p role="alert">{uploadError}</p>}
            </form>
          )}
          {job && (
            <div role="status">
              <p>
                {stages[job.stage]} · {job.processed} / {job.total}
              </p>
              <progress
                value={job.total ? job.processed : undefined}
                max={job.total || 1}
              />
              <small>ID задачи · {job.id}</small>
              {job.error && <p role="alert">{job.error}</p>}
            </div>
          )}
          <p>Сверяйте ответ с цитатами. Объявления могут устареть.</p>
        </aside>
      </div>
    </div>
  );
}
