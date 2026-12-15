"use client";
import { useEffect, useState } from "react";
import { useRealtime } from "../realtime/useRealtime";
import { bytesToBase64 } from "../realtime/client";

export default function RealtimePage() {
  const rtc = useRealtime();
  const { connected, generation, request, connectionVersion } = rtc;
  const [events, setEvents] = useState([]),
    [before, setBefore] = useState(null);
  const [file, setFile] = useState(null),
    [mode, setMode] = useState("reject");
  const [storedPreview, setPreview] = useState(null),
    [busy, setBusy] = useState(false);
  const preview =
    connected && storedPreview?.connectionVersion === connectionVersion
      ? storedPreview
      : null;
  const [progress, setProgress] = useState(""),
    [error, setError] = useState("");
  async function journal(older = false) {
    const page = await rtc.request("audit.list", older ? { before } : {});
    setEvents((old) =>
      older
        ? [
            ...old,
            ...page.events.filter((e) => !old.some((o) => o.id === e.id)),
          ]
        : page.events,
    );
    setBefore(page.nextBefore);
  }
  useEffect(() => {
    if (!connected) return;
    let active = true;
    request("audit.list")
      .then((page) => {
        if (active) {
          setEvents(page.events);
          setBefore(page.nextBefore);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [connected, generation, request]);
  async function run(work) {
    setBusy(true);
    setError("");
    setProgress("");
    try {
      await work();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function exportFile() {
    const info = await rtc.request("csv.export");
    let base64 = "";
    for (let index = 0; index < info.chunks; index++) {
      base64 += (await rtc.request("csv.export.chunk", { id: info.id, index }))
        .data;
      setProgress(`Экспорт: ${Math.round(((index + 1) / info.chunks) * 100)}%`);
    }
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(
      new Blob([bytes], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "students.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setProgress(
      `Экспортировано студентов: ${info.rows}. Ревизия ${info.revision}.`,
    );
  }
  async function previewFile() {
    setPreview(null);
    if (!file || file.size > 1048576)
      throw new Error("Выберите CSV размером до 1 МиБ");
    const data = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
    const upload = await rtc.request("csv.import.start");
    const chunks = Math.ceil(data.length / 12000);
    for (let index = 0; index < chunks; index++) {
      await rtc.request("csv.import.chunk", {
        id: upload.id,
        index,
        data: data.slice(index * 12000, (index + 1) * 12000),
      });
      setProgress(`Загрузка: ${Math.round(((index + 1) / chunks) * 100)}%`);
    }
    setPreview({
      ...(await rtc.request("csv.import.preview", { id: upload.id, mode })),
      connectionVersion,
    });
    setProgress("Предпросмотр готов. Проверьте изменения перед применением.");
  }
  async function commit() {
    const result = await rtc.request("csv.import.commit", { id: preview.id });
    setPreview(null);
    setProgress(
      `Готово: добавлено ${result.created}, обновлено ${result.updated}, пропущено ${result.skipped}.`,
    );
    await journal();
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Администрирование</p>
          <h1>Журнал и обмен данными</h1>
          <p>Действия со студентами, импорт и экспорт CSV.</p>
        </div>
      </div>
      {error && (
        <div className="rtc-error" role="alert">
          {error}
        </div>
      )}
      <div className="transfer-grid">
        <section className="rtc-card">
          <h2>Импорт студентов</h2>
          <p>
            UTF-8, разделитель — запятая. До 2000 строк и 1 МиБ. Шаблон столбцов
            совпадает с экспортом.
          </p>
          <label>
            CSV-файл
            <input
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              onChange={(e) => {
                setFile(e.target.files?.[0] || null);
                setPreview(null);
              }}
            />
          </label>
          <label>
            Если ИСУ уже существует
            <select
              value={mode}
              disabled={busy}
              onChange={(e) => {
                setMode(e.target.value);
                setPreview(null);
              }}
            >
              <option value="reject">Отклонить весь импорт</option>
              <option value="skip">Пропустить существующих</option>
              <option value="update">Обновить существующих</option>
            </select>
          </label>
          <button
            disabled={!rtc.connected || busy || !file}
            onClick={() => run(previewFile)}
          >
            Предпросмотр
          </button>
          {preview && (
            <div className="import-preview">
              <strong>Строк: {preview.rows}</strong>
              <p>
                Добавить: {preview.created} · Обновить: {preview.updated} ·
                Пропустить: {preview.skipped}
              </p>
              <p>
                Совпадений ИСУ: {preview.conflictCount}
                {preview.conflicts.length
                  ? ` (${preview.conflicts.join(", ")}${preview.conflictCount > 30 ? ", …" : ""})`
                  : ""}
              </p>
              {!preview.canApply && (
                <p>Измените режим обработки совпадений или исправьте CSV.</p>
              )}
              <button
                disabled={busy || !rtc.connected || !preview.canApply}
                onClick={() => run(commit)}
              >
                Применить импорт
              </button>
            </div>
          )}
        </section>
        <section className="rtc-card">
          <h2>Экспорт студентов</h2>
          <p>
            Скачать согласованный снимок списка с данными студентов. CSV можно
            использовать как шаблон импорта.
          </p>
          <p>
            Значения, похожие на формулы таблиц, получают защитный апостроф.
          </p>
          <button
            disabled={!rtc.connected || busy}
            onClick={() => run(exportFile)}
          >
            Скачать CSV
          </button>
        </section>
      </div>
      <p className="rtc-progress" role="status">
        {progress}
      </p>
      <section className="rtc-card">
        <div className="rtc-heading">
          <h2>Журнал действий</h2>
          <button
            className="secondary"
            disabled={!rtc.connected || busy}
            onClick={() => run(() => journal())}
          >
            Обновить
          </button>
        </div>
        <p>
          Успешные изменения из интерфейса, импорта и Java API. Новые записи
          появляются автоматически.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>№</th>
                <th>Время</th>
                <th>Действие</th>
                <th>Студент</th>
                <th>Автор</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td>{e.id}</td>
                  <td>{new Date(e.createdAt).toLocaleString("ru-RU")}</td>
                  <td>
                    {{
                      created: "Создание",
                      updated: "Изменение",
                      deleted: "Удаление",
                    }[e.action] || e.action}
                  </td>
                  <td>
                    {e.studentName} (#{e.studentId})
                  </td>
                  <td>{e.actor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!events.length && (
          <p>
            {rtc.connected
              ? "Записей пока нет."
              : "Ждём подключения к журналу…"}
          </p>
        )}
        {before && (
          <button
            className="secondary"
            disabled={!rtc.connected || busy}
            onClick={() => run(() => journal(true))}
          >
            Более ранние записи
          </button>
        )}
      </section>
    </>
  );
}
