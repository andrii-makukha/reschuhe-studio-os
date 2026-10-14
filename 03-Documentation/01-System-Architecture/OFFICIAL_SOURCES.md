# Официальные источники технических решений

Дата проверки ссылок и содержания: **2026-10-14**. Документация в интернете может обновляться. Фактический состав установленного проекта определяется lockfile и отчетом этапа, а не текущей версией на сайте.

| Источник | Что проверено / назначение |
| --- | --- |
| [Node.js Releases](https://nodejs.org/en/about/previous-releases) | Ветка 24 имеет статус LTS; на дату проверки последним LTS указан 24.22.0. |
| [Next.js installation](https://nextjs.org/docs/app/getting-started/installation) | App Router, требования Node.js, отдельный запуск ESLint; сборка и запуск являются разными командами. |
| [TypeScript strict](https://www.typescriptlang.org/tsconfig/strict.html) | Группа строгих проверок типов. |
| [Tailwind + PostCSS](https://tailwindcss.com/docs/installation/using-postcss) | Локальная компиляция CSS через PostCSS. |
| [Drizzle SQLite](https://orm.drizzle.team/docs/sqlite/get-started-sqlite) | Поддержка локального SQLite-драйвера. |
| [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) | Официальный репозиторий драйвера, API и ограничения. |
| [SQLite WAL](https://sqlite.org/wal.html) | Особенности локального WAL, сопутствующие файлы и резервирование. |
| [Vitest guide](https://vitest.dev/guide/) | Локальный unit-test runner и конфигурация. |
| [Playwright introduction](https://playwright.dev/docs/intro) | Установка тестового браузера и браузерные проверки. |
| [ECMA-402 Intl](https://tc39.es/ecma402/) | Стандарт локализации дат, чисел и денежных сумм. |
| [Apple FileVault](https://support.apple.com/en-euro/guide/mac-help/mh11785/mac) | Требования к защите данных Mac и recovery key. |
| [Apple Desktop/Documents in iCloud Drive](https://support.apple.com/en-ie/109344) | Настраиваемая синхронизация Desktop/Documents и поведение файлов. |

Брендовые значения взяты непосредственно из задания владельца. Указанный им [справочник ReSchuhe](https://reschuhe-design-system-8785.makukha-andrii-it.chatgpt.site/#overview) не был доступен инструменту чтения в этой сессии, поэтому его содержимое не объявляется изученным. Публичный сайт и чужие исходники не копировались.

[Технологии](TECHNOLOGY_OVERVIEW.md) · [журнал решений](../00-Project-Management/DECISION_LOG.md).

| [typescript-eslint setup](https://typescript-eslint.io/getting-started/) | Явная flat-конфигурация линтера и поддерживаемые версии TypeScript. |
| [ESLint flat configuration](https://eslint.org/docs/latest/use/configure/configuration-files) | Явные области применения правил и игнорирования генерируемых файлов. |
| [braces advisory](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm) | Непатченная уязвимость исходной вложенной зависимости; цепочка удалена из проекта. |
