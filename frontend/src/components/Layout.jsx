"use client";
import Link from "./NavigationLink";
import bare from "./BareGames.module.css";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { ErrorMessage } from "./Feedback";
import { useAuth } from "../auth/useAuth";
export default function Layout({ children }) {
  const { user, logout } = useAuth();
  const pathname = usePathname();
  const [error, setError] = useState(null);
  const [leaving, setLeaving] = useState(false);
  async function leave() {
    setLeaving(true);
    setError(null);
    try {
      await logout();
    } catch (reason) {
      setError(reason);
      setLeaving(false);
    }
  }
  if (pathname === "/game" || pathname === "/2048") {
    return (
      <div className={bare.shell}>
        <nav aria-label="Меню сайта">
          <Link href="/students">Студенты</Link>
          {" | "}
          <Link href="/profile">Профиль</Link>
          {" | "}
          <Link
            href="/game"
            aria-current={pathname === "/game" ? "page" : undefined}
          >
            Три в ряд
          </Link>
          {" | "}
          <Link
            href="/2048"
            aria-current={pathname === "/2048" ? "page" : undefined}
          >
            2048
          </Link>
          {user?.role === "ADMIN" && (
            <>
              {" "}
              | <Link href="/realtime">Журнал и CSV</Link>
            </>
          )}
        </nav>
        <p>
          {user?.username}{" "}
          <button disabled={leaving} onClick={leave}>
            Выйти
          </button>
        </p>
        <main>
          <ErrorMessage error={error} />
          {children}
        </main>
      </div>
    );
  }
  return (
    <>
      <header className="topbar">
        <div className="container nav">
          <Link className="brand" href="/students">
            <img
              className="brand-photo"
              src="/images/univer/general-mayo.jpg"
              alt="Генерал Майонез"
              width="64"
              height="64"
            />
            Новая общага
          </Link>
          <nav>
            {user?.role === "ADMIN" && (
              <Link
                href="/realtime"
                className={pathname === "/realtime" ? "active" : ""}
              >
                Журнал и CSV
              </Link>
            )}
            <Link
              href="/students"
              className={pathname.startsWith("/students") ? "active" : ""}
            >
              <img
                className="nav-photo"
                src="/images/univer/lunch-break.jpg"
                alt=""
                width="56"
                height="56"
              />
              Студенты
            </Link>
            <Link
              href="/profile"
              className={pathname === "/profile" ? "active" : ""}
            >
              <img
                className="nav-photo"
                src="/images/univer/session-mood.jpg"
                alt=""
                width="56"
                height="56"
              />
              Профиль
            </Link>
            <Link href="/rag" className={pathname === "/rag" ? "active" : ""}>
              Барахолка
            </Link>
            <Link href="/game" className={pathname === "/game" ? "active" : ""}>
              Три в ряд
            </Link>
            <Link href="/2048" className={pathname === "/2048" ? "active" : ""}>
              2048
            </Link>
          </nav>
          <div className="account">
            <span className="badge">
              {user?.role === "ADMIN" ? "Администратор" : "Пользователь"}
            </span>
            <span>{user?.username}</span>
            <button
              className="secondary small"
              disabled={leaving}
              onClick={leave}
            >
              Выйти
            </button>
          </div>
        </div>
      </header>
      <main className="container content">
        <ErrorMessage error={error} />
        {children}
      </main>
      <footer className="container footer">
        Новая общага · Свои люди, свои комнаты
      </footer>
    </>
  );
}
