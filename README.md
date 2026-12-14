# Новая общага — Lab7_final

[Барахолка Вязьмы](http://127.0.0.3:8082/rag) · [Отчёт, архитектура и контрольные вопросы](docs/LAB7.md)

## Запуск на Windows

Запустите Docker Desktop в режиме Linux-контейнеров. Из корня проекта в PowerShell выполните

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/init-env.ps1
docker compose up -d --build
docker compose ps -a
```

При первом запуске Ollama загружает bge-m3 и qwen2.5:3b. Модели работают на CPU и сохраняются в `realtime/data/ollama/models`. Дождитесь завершения `ollama-init` с кодом 0. Для повторного запуска без изменений достаточно `docker compose up -d --no-build`.

Откройте [страницу поиска](http://127.0.0.3:8082/rag) именно по этому адресу. Логин и пароль первого администратора заданы в `BOOTSTRAP_ADMIN_USERNAME` и `BOOTSTRAP_ADMIN_PASSWORD` файла `.env`. [Swagger](http://127.0.0.3:8002/swagger-ui/index.html) доступен отдельно.

В личном режиме можно загрузить JSON Telegram Desktop, следить за индексацией и уточнять ответ по конкретному объявлению. Успешная загрузка заменит текущий архив и историю вопросов владельца. В общем чате участники и три ИИ-персонажа используют демонстрационные объявления. Личный экспорт туда не попадает.

Compose-проект `webprog-lab7-final` хранит БД отдельно от предыдущих версий. Для смены порта сайта меняйте `FINAL_FRONTEND_PORT` и `FINAL_ORIGIN` вместе. Для параллельной работы с другими версиями используйте отдельные случайные `FINAL_JWT_SECRET` и `FINAL_SERVICE_TOKEN` в `.env`.

## Лабораторная 6 — WebRTC

У ADMIN появилась страница **Журнал и CSV** (`/realtime`) и уведомления об изменении студентов. Журнал, CSV и уведомления передаются по настоящему RTCDataChannel между браузером и отдельным Node.js-сервисом. Java сохраняет JWT, бизнес-правила и БД. Nginx маршрутизирует страницы/BFF и сигналинг.

- Постоянный журнал только в Node.js/Docker volume. Java отправляет каждое событие после commit через HTTP, Node рассылает его по WebRTC; таблицы событий и polling в Java нет.
- CSV UTF-8 с кавычками/многострочными полями, порционной передачей, прогрессом и предпросмотром.
- Конфликты ИСУ: отклонить / пропустить / обновить. Изменения после предпросмотра дают 409; пакет применяется атомарно.
- Проверки ADMIN/Origin, heartbeat, переподключение и актуализация кеша по ревизии Java.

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

## Игры

После входа доступны [«Три в ряд»](http://127.0.0.3:8082/game) и [2048](http://127.0.0.3:8082/2048).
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

Открой http://localhost:5173. Настройки `.env.local`: `BACKEND_URL=http://127.0.0.3:8002`, `APP_ORIGIN=http://localhost:5173`, `COOKIE_SECURE=false`. Это серверные переменные, в браузер они не передаются.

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
$env:WEB_URL="http://127.0.0.3:8082"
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

Оформление страниц: [три режима и сохранение выбора](docs/APPEARANCE.md).
