"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { RealtimeClient } from "./client";
import { notifyStudentChanged } from "../api/studentEvents";
import { RealtimeContext } from "./useRealtime";

export function RealtimeProvider({ children }) {
  const [status, setStatus] = useState("Подключение…");
  const [notification, setNotification] = useState(null);
  const [generation, setGeneration] = useState(0);
  const [connectionVersion, setConnectionVersion] = useState(0);
  const client = useRef(null);
  const refreshTimer = useRef(null);
  const router = useRouter();
  useEffect(() => {
    const connection = new RealtimeClient(setStatus, (event) => {
      if (event.type === "students.changed" || event.type === "connected") {
        setGeneration((n) => n + 1);
        if (event.type === "connected") setConnectionVersion((n) => n + 1);
        if (event.event) setNotification(event);
        notifyStudentChanged();
        clearTimeout(refreshTimer.current);
        refreshTimer.current = setTimeout(() => router.refresh(), 200);
      }
    });
    client.current = connection;
    connection.connect();
    return () => {
      clearTimeout(refreshTimer.current);
      connection.stop();
    };
  }, [router]);
  const request = useCallback(
    (type, payload) =>
      client.current?.request(type, payload) ??
      Promise.reject(new Error("Подключение не готово")),
    [],
  );
  const connected = status === "Подключено · WebRTC";
  return (
    <RealtimeContext.Provider
      value={{ status, connected, request, generation, connectionVersion }}
    >
      <aside className="realtime-banner" aria-live="polite">
        <span className={connected ? "rtc-dot online" : "rtc-dot"} />
        <span>{status}</span>
        {notification && (
          <span className="rtc-notice">
            {
              { created: "Добавлен", updated: "Изменён", deleted: "Удалён" }[
                notification.event.action
              ]
            }
            : {notification.event.studentName}
            {notification.count > 1 && ` · событий: ${notification.count}`}
            <button
              className="secondary small"
              onClick={() => setNotification(null)}
              aria-label="Закрыть уведомление"
            >
              ×
            </button>
          </span>
        )}
      </aside>
      {children}
    </RealtimeContext.Provider>
  );
}
