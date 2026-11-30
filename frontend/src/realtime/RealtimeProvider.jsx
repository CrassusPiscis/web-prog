/* eslint-disable react/immutability -- effect-local connection lifecycle */
"use client";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useCallback,
} from "react";
import { notifyStudentChanged } from "../api/studentEvents";
const Context = createContext(null);
// eslint-disable-next-line react/only-export-components
export const useRealtime = () => useContext(Context);
export function RealtimeProvider({ children }) {
  const [status, setStatus] = useState("Подключение"),
    [notice, setNotice] = useState(""),
    [job, setJob] = useState(null);
  const ref = useRef(null),
    pending = useRef(new Map()),
    chunks = useRef(new Map());
  const request = useCallback(
    (type, payload = {}) =>
      new Promise((resolve, reject) => {
        const channel = ref.current;
        if (!channel || channel.readyState !== "open") {
          reject(Error("Нет WebRTC-соединения"));
          return;
        }
        if (channel.bufferedAmount > 512 * 1024) {
          reject(Error("Очередь передачи заполнена"));
          return;
        }
        const requestId = crypto.randomUUID();
        const timer = setTimeout(() => {
          pending.current.delete(requestId);
          reject(Error("Тайм-аут команды"));
        }, 120000);
        pending.current.set(requestId, { resolve, reject, timer });
        channel.send(JSON.stringify({ type, requestId, ...payload }));
      }),
    [],
  );
  useEffect(() => {
    let stopped = false,
      pc,
      retry,
      heartbeat,
      attempt = 0;
    const rejectPending = () => {
      for (const p of pending.current.values()) {
        clearTimeout(p.timer);
        p.reject(Error("Соединение прервано"));
      }
      pending.current.clear();
    };
    async function connect() {
      if (stopped) return;
      try {
        setStatus("Подключение");
        const auth = await fetch("/api/users/me", { cache: "no-store" });
        if (!auth.ok) throw Error("Проверьте вход в систему");
        pc = new RTCPeerConnection({ iceServers: [] });
        const current = pc;
        const channel = pc.createDataChannel("dormitory", { ordered: true });
        ref.current = channel;
        channel.onopen = () => {
          if (stopped) return;
          attempt = 0;
          setStatus("WebRTC подключён");
          request("ping").catch(() => {});
          heartbeat = setInterval(
            () => request("ping").catch(() => current.close()),
            15000,
          );
        };
        channel.onmessage = (event) => {
          const m = JSON.parse(event.data);
          if (m.type === "result" || m.type === "error") {
            const p = pending.current.get(m.requestId);
            if (p) {
              clearTimeout(p.timer);
              pending.current.delete(m.requestId);
              if (m.type === "error") p.reject(Error(m.error));
              else p.resolve(m);
            }
            return;
          }
          if (m.type === "student.changed") {
            setNotice(`${m.event.action}: ${m.event.student_name}`);
            notifyStudentChanged();
          }
          if (m.type === "job.progress")
            setJob((old) => ({ ...old, ...m.job }));
          if (m.type === "export.chunk") {
            const part = Uint8Array.from(atob(m.data), (c) => c.charCodeAt(0));
            const list = chunks.current.get(m.jobId) || [];
            list.push(part);
            chunks.current.set(m.jobId, list);
          }
          if (m.type === "export.failed") {
            chunks.current.delete(m.jobId);
            setJob({ id: m.jobId, state: "failed", error: m.error });
          }
          if (m.type === "export.done") {
            const blob = new Blob(chunks.current.get(m.jobId) || [], {
              type: "text/csv;charset=utf-8",
            });
            chunks.current.delete(m.jobId);
            const url = URL.createObjectURL(blob),
              a = document.createElement("a");
            a.href = url;
            a.download = "students.csv";
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            setJob({ id: m.jobId, state: "completed", processed: m.processed });
          }
        };
        pc.onconnectionstatechange = () => {
          if (stopped || pc !== current) return;
          if (
            ["failed", "disconnected", "closed"].includes(
              current.connectionState,
            )
          ) {
            ref.current = null;
            rejectPending();
            chunks.current.clear();
            clearInterval(heartbeat);
            setStatus("Переподключение");
            current.onconnectionstatechange = null;
            current.close();
            clearTimeout(retry);
            retry = setTimeout(
              connect,
              Math.min(30000, 1000 * 2 ** attempt++) + Math.random() * 500,
            );
          }
        };
        await pc.setLocalDescription(await pc.createOffer());
        if (pc.iceGatheringState !== "complete")
          await new Promise((resolve, reject) => {
            const timeout = setTimeout(
              () => reject(Error("ICE timeout")),
              10000,
            );
            pc.onicegatheringstatechange = () => {
              if (pc.iceGatheringState === "complete") {
                clearTimeout(timeout);
                resolve();
              }
            };
          });
        if (stopped) {
          pc.close();
          return;
        }
        const response = await fetch("/realtime/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pc.localDescription),
        });
        const answer = await response.json();
        if (!response.ok) throw Error(answer.error || "Ошибка сигналинга");
        await pc.setRemoteDescription(answer);
      } catch (error) {
        if (stopped) return;
        setStatus(error.message);
        if (pc) {
          pc.onconnectionstatechange = null;
          pc.close();
        }
        clearTimeout(retry);
        retry = setTimeout(connect, 5000);
      }
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(heartbeat);
      rejectPending();
      ref.current = null;
      if (pc) {
        pc.onconnectionstatechange = null;
        pc.close();
      }
    };
  }, [request]);
  return (
    <Context.Provider value={{ status, notice, job, setJob, request }}>
      {children}
    </Context.Provider>
  );
}
