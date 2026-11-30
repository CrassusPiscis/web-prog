"use client";
import { useEffect, useState } from "react";
import { useRealtime } from "./RealtimeProvider";
export default function RealtimePage() {
  const { status, notice, job, setJob, request } = useRealtime();
  const [events, setEvents] = useState([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [policy, setPolicy] = useState("reject"),
    [acceptErrors, setAcceptErrors] = useState(false);
  useEffect(() => {
    if (status === "WebRTC подключён") {
      const id = sessionStorage.getItem("dormitory.lastImport");
      if (id)
        request("job.status", { jobId: id })
          .then((r) => setJob(r.job))
          .catch(() => {});
    }
  }, [status, request, setJob]);
  async function act(fn) {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function upload(file) {
    if (!file) return;
    await act(async () => {
      const start = await request("import.start", { size: file.size });
      sessionStorage.setItem("dormitory.lastImport", start.jobId);
      setJob({
        id: start.jobId,
        state: "uploading",
        size: file.size,
        received: 0,
      });
      for (let offset = 0; offset < file.size; offset += 12000) {
        const bytes = new Uint8Array(
          await file.slice(offset, offset + 12000).arrayBuffer(),
        );
        const data = btoa(String.fromCharCode(...bytes));
        const r = await request("import.chunk", { jobId: start.jobId, data });
        setJob((j) => ({ ...j, received: r.received }));
      }
      await request("import.finish", { jobId: start.jobId });
    });
  }
  return (
    <>
      <h1>Журнал и CSV</h1>
      <p role="status">{status}</p>
      {notice && <p className="badge">{notice}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <section className="card" style={{ padding: 24, marginBottom: 20 }}>
        <h2>Импорт CSV</h2>
        <p>
          UTF-8, запятая, заголовки:
          fullName,group,isuId,dormitory,room,moveInDate,foreigner,notes. До 20
          МБ и 20 000 записей.
        </p>
        <input
          type="file"
          accept=".csv,text/csv"
          disabled={busy}
          onChange={(e) => upload(e.target.files?.[0])}
        />
        <label>
          При существующем ИСУ
          <select value={policy} onChange={(e) => setPolicy(e.target.value)}>
            <option value="reject">Отклонить весь пакет</option>
            <option value="skip">Пропустить</option>
            <option value="update">Обновить</option>
          </select>
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={acceptErrors}
            onChange={(e) => setAcceptErrors(e.target.checked)}
          />{" "}
          Разрешаю пропустить некорректные строки из отчёта
        </label>
        {job && (
          <div>
            <p>
              Задание {job.id}: {job.state}; получено {job.received || 0} байт;
              обработано {job.processed || 0}; корректно {job.valid ?? "-"};
              ошибок {job.errorCount || 0}
            </p>
            {job.error && <p className="error">{job.error}</p>}
            {job.preview && (
              <pre style={{ overflow: "auto", maxHeight: 240 }}>
                {JSON.stringify(job.preview, null, 2)}
              </pre>
            )}
            {job.errors?.length > 0 && (
              <pre style={{ overflow: "auto", maxHeight: 180 }}>
                {JSON.stringify(job.errors, null, 2)}
              </pre>
            )}
            {job.result && <pre>{JSON.stringify(job.result, null, 2)}</pre>}
            {job.state === "preview" && (
              <button
                disabled={busy || !job.valid}
                onClick={() =>
                  act(async () => {
                    const r = await request("import.commit", {
                      jobId: job.id,
                      policy,
                      acceptErrors,
                    });
                    setJob(r.job);
                  })
                }
              >
                Подтвердить импорт
              </button>
            )}
          </div>
        )}
        <p>
          Если данные изменились после предпросмотра, загрузите файл заново.
          Политика применяется атомарно ко всем корректным строкам.
        </p>
        <button
          className="secondary"
          disabled={busy}
          onClick={() =>
            act(async () => {
              await request("export.start");
            })
          }
        >
          Экспортировать CSV
        </button>
      </section>
      <section className="card" style={{ padding: 24 }}>
        <h2>Журнал действий</h2>
        <button
          disabled={busy}
          onClick={() =>
            act(async () => setEvents((await request("audit.list")).events))
          }
        >
          Обновить журнал
        </button>
        {events.length > 0 && (
          <button
            className="secondary"
            disabled={busy}
            onClick={() =>
              act(async () => {
                const r = await request("audit.list", {
                  before: events.at(-1).id,
                });
                setEvents((old) => [...old, ...r.events]);
              })
            }
          >
            Предыдущие события
          </button>
        )}
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Время</th>
                <th>Кто</th>
                <th>Действие</th>
                <th>Студент</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td>{e.id}</td>
                  <td>{e.created_at}</td>
                  <td>{e.actor}</td>
                  <td>{e.action}</td>
                  <td>
                    {e.student_name} (#{e.student_id})
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
