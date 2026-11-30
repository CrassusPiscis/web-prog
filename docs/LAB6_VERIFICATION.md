# Проверка восстановления LAB6

30 ноября 2026. Целевая ветка API_part2.

- Восстановлены отсутствовавшие Java-классы, Node.js, nginx, React realtime-компоненты и страница.
- Production-сборка Next.js и Java/Docker прошла.
- Java: 5 тестов прошли; frontend: 11 тестов прошли; CSV-worker: 3 теста прошли.
- Frontend lint: без замечаний. npm audit realtime: 0 уязвимостей после обновления werift и csv-parse.
- scripts/verify-lab5.mjs: SSR, JWT refresh, CSRF, CRUD/кеш, 404, logout прошли на общей nginx-точке входа.
- scripts/verify-lab6.mjs: ревизии, устаревший preview 409, откат reject, атомарное обновление, повторный commit без второго события, запрет служебного endpoint без секрета.
- Браузер Edge: настоящее WebRTC-соединение, уведомление created, просмотр аудита, загрузка CSV, preview, update по ИСУ, многострочное поле, CSV download, Origin 403.
- При остановленном realtime Java продолжила изменения. После запуска SQLite-аудит догнал Java outbox: проверены одинаковые count/max(id), включая события, созданные при остановке Node.
- nginx -t успешен; Docker DNS upstream обновляется после пересоздания контейнеров.

Временные студенты проверок удаляются только после сверки их уникального ИСУ/маркера. Существующие студенты не изменялись. Outbox и аудит сохраняют историю тестовых действий как положено.

## Повторить проверки

```powershell
npm.cmd test --prefix frontend
npm.cmd run lint --prefix frontend
npm.cmd test --prefix realtime
node scripts/verify-lab5.mjs
node scripts/verify-lab6.mjs
```

Тесты с реальной БД требуют работающего Compose и администратора из .env. .env в Git не добавляется. Подробный ручной сценарий и ограничения находятся в LAB6_GUIDE.md.
