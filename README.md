# Новая общага — Lab7

[Подробный отчёт, схема, проверка и ответы на 20 вопросов](docs/LAB7.md)

## Запуск ЛР №7

Из корня проекта в PowerShell при запущенном Docker Desktop выполните

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/init-env.ps1
docker compose up -d --build
docker compose exec ollama ollama pull bge-m3
docker compose exec ollama ollama pull qwen2.5:3b
docker compose exec ollama ollama list
```

По умолчанию Docker публикует порты только на 127.0.0.1. Переменная LAB_BIND_IP задаёт адрес привязки. Для Ollama зафиксирован проверенный образ по SHA-256, чтобы обычный запуск не скачивал новую версию автоматически. Модели хранятся в realtime/data/ollama на диске проекта. Папка исключена из Git и контекста сборки. Под образ Ollama оставьте запас места на диске Docker, при распаковке он может занять больше 12 ГБ. На диске проекта потребуется ещё около 4 ГБ для моделей. Откройте [Барахолку](http://localhost:8080/rag) на том же ПК. Используйте именно localhost при стандартном APP_ORIGIN. Войдите под ADMIN из локального .env (BOOTSTRAP_ADMIN_USERNAME и BOOTSTRAP_ADMIN_PASSWORD). При необходимости после входа выберите «Барахолка» в меню.

В Telegram Desktop откройте «ВЯЗЬМА БАРАХОЛКА» → меню чата → экспорт истории → машиночитаемый JSON без медиа. Выберите result.json на странице и запустите индексацию. Дождитесь «Индекс готов». Не закрывайте контейнеры. Браузер можно обновить. После окончания обновите страницу, если сессия истекла. Задавать вопросы могут также пользователи USER. Все авторизованные пользователи видят цитаты и имена авторов, поэтому используйте закрытый учебный стенд.

Для короткой демонстрации на выгрузке от 14.12.2026 можно сначала создать подвыборку из четырёх сообщений командой ниже (Node.js 24+). Подставьте свой путь и загрузите полученный realtime/data/demo.json через ту же форму. Без --demo скрипт только печатает статистику. Полный индекс на CPU может строиться долго. Каждая успешная загрузка заменяет предыдущий индекс.

```powershell
node scripts/rag-export.mjs "C:\путь\к\result.json" --demo
```

Спросите «Сколько стоит чайник из сообщения ID 41077 и какая у него марка?». Для диагностики используйте docker compose logs --tail 50 realtime ollama. Если загрузка моделей прервалась, повторите соответствующую команду pull. Остановка без удаления томов выполняется через docker compose down. Экспорт и индекс не входят в репозиторий.


Next.js 16 (App Router) + React + Context API + RxJS; Spring Boot + Spring Security + jOOQ; PostgreSQL; отдельный Node.js-сервис + WebRTC (werift); Nginx.

## Повторный запуск готового стенда

Откройте Docker Desktop и в корне проекта выполните `docker compose up -d --no-build`. В Docker Desktop проект называется `webprog-lab4`. Имя сохранено для доступа к существующим томам. Рабочий индекс хранится в томе `webprog-lab4_realtime_data`, повторная загрузка при обычном перезапуске не требуется. Команда `docker compose stop` останавливает стенд без удаления баз.

## Проверка с локальной Ollama без Docker

Используйте Node.js 24 или новее. Если Ollama уже установлена на компьютере и слушает 127.0.0.1:11434, скачайте bge-m3 и qwen2.5:3b командами ollama pull. Если модели были скачаны в проект, задайте OLLAMA_MODELS равным полному пути к realtime/data/ollama/models до запуска ollama serve.

```powershell
node scripts/rag-local.mjs index "C:\путь\к\result.json"
node scripts/rag-local.mjs stats
node scripts/rag-local.mjs ask "Сколько стоит чайник из сообщения ID 41077 и какая у него марка?"
```

Автономный скрипт обращается к тому же worker, что и веб-сервис, и хранит SQLite в realtime/data/rag.sqlite. У контейнера отдельный том realtime_data. Во время работы индексации через сайт дождитесь её окончания перед запуском команды index для того же файла базы. При обрыве повторите загрузку того же JSON. Готовые партии будут взяты из промежуточной таблицы.

## Лабораторная 6 — WebRTC

У ADMIN появилась страница **Журнал и CSV** (`/realtime`) и уведомления об изменении студентов. Журнал, CSV и уведомления передаются по настоящему RTCDataChannel между браузером и отдельным Node.js-сервисом. Java сохраняет JWT, бизнес-правила и БД. Nginx маршрутизирует страницы/BFF и сигналинг.

- Постоянный журнал только в Node.js/Docker volume. Java отправляет каждое событие после commit через HTTP, Node рассылает его по WebRTC; таблицы событий и polling в Java нет.
- CSV UTF-8 с кавычками/многострочными полями, порционной передачей, прогрессом и предпросмотром.
- Конфликты ИСУ: отклонить / пропустить / обновить. Изменения после предпросмотра дают 409; пакет применяется атомарно.
- Проверки ADMIN/Origin, heartbeat, переподключение и актуализация кеша по ревизии Java.

После обновления обязательно выполните `scripts/init-env.ps1`: он добавит отдельный служебный секрет, сохранив старые пароли. Сайт остаётся на http://localhost:8080. Демонстрация по умолчанию рассчитана на браузеры того же ПК; для другого компьютера настройте `LAB_BIND_IP`, `RTC_PUBLIC_IP`, `APP_ORIGIN` и UDP-порты.

**Запуск, сценарий защиты, архитектура, ограничения и ответы на вопросы:** [docs/LAB6_GUIDE.md](docs/LAB6_GUIDE.md).

## Обновление доставки событий (без outbox)

`StudentEvents` разделён: DTO события, service формирования события, repository/service ревизий, listener после commit и HTTP-клиент доставки. Node.js хранит журнал и устраняет дубли по UUID события. Неподтверждённые отправки повторяются из памяти Java; при перезапуске Java они теряются. Студенты и подтверждённый журнал сохраняются.

При переходе с прежней реализации один раз выполните:

```powershell
docker compose stop backend
docker compose up -d postgres
docker compose up -d --no-deps --build realtime
node scripts/migrate-student-events.mjs
docker compose up --build -d
```

Миграция сохраняет резервную копию старых событий в `tmp/`, проверяет их наличие в журнале Node и только после этого удаляет `student_outbox`. На новой базе таблица событий не создаётся. Подробности и новые точки кода — в [руководстве](docs/LAB6_GUIDE.md).

## Запуск на Windows

Открой Docker Desktop. Из корня проекта:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/init-env.ps1
docker compose up --build -d
docker compose ps
```

Сайт: http://localhost:8080. Swagger Java: http://localhost:8000/swagger-ui/index.html.
Логин администратора берётся из `BOOTSTRAP_ADMIN_USERNAME` (обычно `admin`), пароль — из `BOOTSTRAP_ADMIN_PASSWORD` локального `.env`. Обычный пользователь создаётся через регистрацию. `.env` не публикуется.

Если backend и БД уже запущены, обновить только frontend:

```powershell
docker compose up -d --no-deps --build frontend
```

Остановить с сохранением базы: `docker compose down`. Флаг `-v` удаляет volume базы.
Имя Compose-проекта намеренно осталось `webprog-lab4`, чтобы продолжить использовать существующую базу. Миграция на Next.js не требует удаления/пересоздания данных.

При смене порта frontend задай в корневом `.env` также `APP_ORIGIN`, например `FRONTEND_PORT=8090` и `APP_ORIGIN=http://localhost:8090`. Открывай сайт именно по этому origin. Для HTTPS установи `COOKIE_SECURE=true`.

## Игры

После входа доступны [«Три в ряд»](http://localhost:8080/game) и [2048](http://localhost:8080/2048).
Логика и рекорды работают в браузере. Описание и сценарии защиты:
[MATCH3.md](docs/MATCH3.md), [GAME2048.md](docs/GAME2048.md).

## Структура проекта

- `frontend/` — Next.js, интерфейс студентов и игры.
- `backend/` — Java API, авторизация и PostgreSQL.
- `realtime/` — Node.js, журнал, CSV и WebRTC.
- `gateway/` — актуальная конфигурация Nginx.
- `scripts/` — настройка окружения, миграция, демонстрационные данные и проверки.
- `postman/backend.postman_collection.json` — запросы к действующему Java API.
- `docs/` — инструкции по текущей архитектуре и играм.

Запуск всех сервисов описан в корневом `docker-compose.yml`. Локальные настройки
IntelliJ, `.env`, выгрузка `audit.jsonl`, резервные копии `tmp/` и результаты
проверок `output/` не включаются в Git. Старые версии лабораторных доступны
в истории репозитория.

## Разработка frontend

Нужны Node.js 24 LTS и npm. Backend и PostgreSQL можно оставить в Docker.

```powershell
cd frontend
Copy-Item .env.example .env.local
npm.cmd ci
npm.cmd run dev
```

Открой http://localhost:5173. Настройки `.env.local`: `BACKEND_URL=http://127.0.0.1:8000`, `APP_ORIGIN=http://localhost:5173`, `COOKIE_SECURE=false`. Это серверные переменные, в браузер они не передаются.

## Серверный рендеринг и авторизация

- Настоящий SSR: список, карточка и данные для редактирования загружаются сервером Next.js до выдачи страницы. Профиль приходит с серверной проверкой пользователя.
- Файловая маршрутизация: `/login`, `/register`, `/students`, `/students/[id]`, `/students/new`, `/students/[id]/edit`, `/profile`.
- `src/proxy.js` защищает маршруты до рендеринга; в Next.js 16 это новое название middleware. Текущая роль проверяется через Java, а не берётся на веру из cookie.
- JWT access/refresh находятся в HttpOnly + SameSite=Lax cookie. Java выпускает и проверяет JWT; Next.js только хранит/передаёт их и обновляет через Java API.
- BFF `/api/[...path]` передаёт разрешённые запросы Java-серверу. Пароли, бизнес-правила, роли, jOOQ и БД остаются в Java.
- CSRF-защита изменяющих запросов на стороне Next.js: обязательный совпадающий Origin, блокировка cross-site запросов. JWT в Java по-прежнему передаётся как Bearer.
- Кеш данных студентов: Next fetch cache, 60 секунд, ключ включает Authorization. Перед кешем выполняется живая проверка пользователя. После успешного POST/PUT/DELETE тег `students` немедленно инвалидируется.
- Синхронизация вкладок через BroadcastChannel и обновление при возврате во вкладку. Карточка вызывает `router.refresh()`, список перезагружает RxJS-поток.
- Все прежние фильтры, поиск, сортировка, пагинация, CRUD, валидация, роли и оформление сохранены.
- Состояния загрузки в списке/формах и навигационных ссылках, error boundary, 404 и страница недостаточных прав.
- Production Docker запускает Node.js/Next.js standalone от непривилегированного пользователя вместо статического Nginx.

## Проверки

```powershell
cd frontend
npm.cmd test
npm.cmd run lint
npm.cmd run build
```

Проверка с работающим Docker из корня проекта:

```powershell
node scripts/verify-web.mjs
```

Этот скрипт использует администратора из `.env`, создаёт одну временную запись студента и удаляет её. Проверяет SSR HTML, JWT refresh, CSRF, CRUD, инвалидацию кеша, ошибки, logout. Если сайт на другом адресе, задай `WEB_URL`.

Проверки Node.js: `cd realtime`, затем `npm.cmd test`.
WebRTC/CSV: `node scripts/verify-lab6.mjs` (изолированное окружение, см. [руководство](docs/LAB6_GUIDE.md)).
Игры: `node scripts/verify-game.mjs` и `node scripts/verify-2048.mjs` (Playwright + Chrome).

Backend при необходимости: `cd backend`, затем `.\mvnw.cmd -B -ntp test` (JDK 21+).

## Как ориентироваться

```text
frontend/src/
  app/          серверные страницы, layouts, API route handlers, error/404
  proxy.js      middleware: сессия, refresh, перенаправления, проверка роли
  server/       HTTP к Java, cookie, кеш, серверные проверки пользователя
  views/        интерактивные React-компоненты экранов
  components/   таблица, меню, фильтры, пагинация, состояния, синхронизация
  auth/         Context пользователя, полученного при SSR
  api/          браузерные запросы к Next.js BFF и сообщения между вкладками
  reactive/     RxJS-поток списка с отменой и задержкой ввода
  hooks/        подписка React на поток
  utils/        начальные фильтры и валидация
```

Разбор SSR, авторизации и кеша: [docs/SSR_GUIDE.md](docs/SSR_GUIDE.md).

## Границы учебной реализации

Logout удаляет cookie, но Java пока не ведёт таблицу refresh-сессий/отзыва токенов. Копия JWT остаётся действующей до срока истечения, пока аккаунт действителен. Cookie общие для вкладок одного браузерного профиля: разные пользователи одновременно требуют разных профилей/инкогнито.

В шестой лабораторной ADMIN получает изменения через WebRTC, включая изменения через Swagger и импорт. Для USER сохраняется обновление при возврате во вкладку. Ключ кеша включает ревизию списка из Java, поэтому новое чтение после изменения не ждёт истечения 60 секунд.

При локальном HTTP `COOKIE_SECURE=false`; для HTTPS нужно `true`. HttpOnly закрывает чтение токенов JavaScript-кодом, но не устраняет все последствия XSS.
