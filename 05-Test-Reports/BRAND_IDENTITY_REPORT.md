# Логотип и компоновка перед Stage07

05.11.2026 · отдельное поручение владельца после09da77b. **READY FOR OWNER REVIEW.** Stage07 Processing/Responsibility/QC не начинается этой правкой.

## Что изменено

Подключен канонический RS-знак, единый для обычного входа, боковой панели и компактной шапки. ReSchuhe/Studio OS остаются текстовой подписью приложения. Сохранены Onest, палитра, native controls, существующие navigation guards и motion foundation.

Оригинал взят из уже документированного [справочника бренда](https://reschuhe-design-system-8785.makukha-andrii-it.chatgpt.site/assets/reschuhe-rs.svg). Прямая загрузка получила401; существующий авторизованный браузер показал раздел «Канонический RS» с тем же URL. Экспортирован только этот file asset через pageAssets; публичный сайт и его код не менялись. Результат — `01-Application/public/brand/reschuhe-rs.svg`,8190bytes,4096×4096,viewBox0 0 4096 4096,fill`#357A66`,SHA-256`d7da3f0cc4b268c049a3695e1c3e759bbf2d46a9a8f482d0d92537ccf248d3a5`.

Файл сохранен байт-в-байт, включая исходную metadata. Проверены XML/path: нет DTD/entities, script, foreignObject, embedded image, внешних href, on* обработчиков или URL paint servers. Подпись C2PA отдельно не проверялась. Новый знак не генерировался; SVG не перекрашивался, не фильтровался и не перерисовывался.

`BrandIdentity` использует локальный Next Image с reserved square dimensions, unoptimized и object-fit:contain. Темный фон получает светлую подложку, сохраняя исходный цвет SVG. Декоративное изображение имеет пустой alt/aria-hidden; ссылки сохраняют локализованное доступное имя приложения. Все ресурсы при работе локальные, без браузерной загрузки с исходного сайта.

Фактические файлы: `src/components/brand-identity.tsx`, прежние `application-shell.tsx` и `access-screen.tsx`, адресные правила `globals.css`, новый `tests/browser/brand-identity.spec.ts` и отдельный branding bundle в существующем browser runner. Серверные business/access modules, permissions, миграции1–4, SQL, package/lockfile не менялись.

## Воспроизведение и исправление обрезки

До правки приложение использовало фиксированные240px sidebar и увеличиваемую надпись1.75rem. `brand-before-01`:2/2 ожидаемых FAIL в Chromium и2/2 в WebKit, DE/RU,1100×620 и CSS text200. Снимки100/200 сохранены до проверки границ. Реальный Range текста выходил за ссылку/панель, исходный дефект подтвержден.

Колонка теперь `min(15rem,320px)`: растет вместе с текстом до320px, затем знак и полная подпись могут занимать отдельные строки. Текст не уменьшается, html font-size не переопределяется приложением. Ограничение ширины не сжимает соседнюю рабочую область до нечитабельных карточек. Заголовок и управляющие группы получают переносы. Глобальный overflow:visible не добавлялся; native вертикальная прокрутка навигации сохранена. Line-height1.5 в подписи оставляет Onest внутри доступной ссылки.

Промежуточный `brand-after-01` не объявлялся успешным: Chromium4/6, WebKit0/6. Узкий вход выявил2px выступа текстового Range из введенной line-height1.2; исправлена геометрия до1.5. Просмотр screenshot выявил сжатие карточек при расширении панели до480px; добавлен предел320px. Первоначальный тест Tab→ShiftTab не учитывал обычное macOS WebKit поведение: helper использует Option/Alt+Tab для кликабельных элементов, без изменения настроек системы/браузера и без искусственных tabindex. [Документация Apple о Tab/Option-Tab](https://support.apple.com/guide/safari/keyboard-shortcuts-and-gestures-cpsh003/mac).

`brand-after-02`:6/6 Chromium +6/6 WebKit, exit0. Полный окончательный verify выполняется отдельно ниже. Ранние журналы и diagnostic PNG остаются локально ignored; before evidence сохранено отдельно, исторические Stage03–06 результаты не перезаписаны.

## Найденная общей регрессией компоновка заказа

Первый полный `brand-verify-01` завершился exit1:238/242 browser checks PASS, четыре отказа — прежние order/pricing text200 проверки в обоих браузерах. Новые шесть branding cases в каждом engine прошли; общий результат не объявлялся успешным. Typecheck/lint/289unit/workspace/build прошли; lifecycle/cookies/access-lifecycle из-за browser FAIL не запускались.

Отдельный изолированный диагностический запуск подтвердил1120px scrollWidth при1100px viewport. Четыре фиксированные колонки quantity summary давали154.5px для немецких подписей до232px; это не ошибка технического ID. [Геометрия](BRAND_IDENTITY_ORDER_OVERFLOW_GEOMETRY.json), [снимок](BRAND_IDENTITY_ORDER_OVERFLOW_CHROMIUM.png). Сетка изменена на `repeat(auto-fit,minmax(min(100%,10rem),1fr))`, старый mobile fixed2 override удален. Правила денежных итогов15rem сохранили приоритет. Адресно разрешен перенос dt внутри карточки позиции и длинного eyebrow внутри карточки входа; пользовательский размер шрифта сохранен.

`brand-target-03`: прежние order/pricing text200 cases без ослабления assertions —2/2 Chromium+2/2 WebKit PASS. Добавлены два DE/RU сценария сохраненного TEST-заказа с открытыми intake details: настоящие строки dt проверяются внутри своих колонок. Первый `brand-test-03` выявил конфликт одинакового синтетического имени между DE/RU (409), исправлено только имя fixture; duplicate safeguard приложения не менялся. `brand-test-04`:8/8 в каждом браузере PASS, включая узкий login eyebrow. Полная [история диагностических запусков](BRAND_IDENTITY_DIAGNOSTIC_SUMMARY.json) сохранена отдельно от окончательного gate.

## Что проверяют новые browser tests

Восемь сценариев: DE/RU × sidebar/компактная навигация/вход/сохраненный TEST-заказ. Для первых трех областей, для каждой комбинации100/125/150/175/200% CSS текста. Desktop1100×620, collapsed768×620, узкий вход320×620, reduced motion. Проверяется:

- Реальная загрузка SVG: local currentSrc, декодирование4096×4096, точный SHA полученного HTTP body, сохраненная квадратная пропорция, отсутствие обрезки предками.
- Границы Range обеих подписей внутри ссылки/области, отсутствие горизонтального переполнения; computed font-size действительно увеличивается в заданной пропорции.
- Полные подписи DE/RU, сохраненный TEST-ввод на входе и пустой пароль без отправки формы.
- Видимый, не перекрытый и доступный в окне клавиатурный focus языка/выхода/входа; в компактной навигации Enter→nativeDialog→Escape→возврат на trigger.
- Реальные строки quantity/metadata dt помещаются в свои колонки после сохранения позиции и раскрытия intake details при text200; eyebrow входа помещается в карточку.
- Отсутствие внешних HTTP origins при работе.

CSS text scaling не означает настоящий browser zoom. Автоматический WebKit не объявляется ручным Safari. Полный WCAG-аудит, VoiceOver, другой Mac и визуальная приемка владельцем не заявляются.

## Основная база

Перед правкой снят новый read-only baseline всех фактических35таблиц, включая metadata и hashes прежних строк без вывода самих записей: [BRAND_IDENTITY_BASELINE.json](BRAND_IDENTITY_BASELINE.json). Schema4/dataset`8bf70d40-643d-454e-bc7e-6374b67a7205`, owner1/roles2/credential1/bootstrap1. Фактические sessions4/security events10 отличаются от прошлого отчета; сохраняются текущие строки, а не предположение о пустой базе.

Миграции, bootstrap, новый пароль, изменения сотрудников/клиентов/заказов/тарифов не запрашивались и не выполнялись. Работа UI и tests изолированы от main. Прежний owned preview65487/65488 проверен и штатно остановлен до новой сборки; чужие процессы не трогали. После окончательного gate и нового preview readonly сверка всех35таблиц/metadata/ledger совпала полностью: [BRAND_IDENTITY_MAIN_FINAL.json](BRAND_IDENTITY_MAIN_FINAL.json), integrityok/FK0. Owner1/roles2/credential1/bootstrap1/sessions4/events10 сохранены, новых main записей нет.

## Окончательная проверка и handoff

Полный `brand-verify-02` завершен сexit0 на Node24.19.0:

| Проверка | Фактический результат |
| --- | --- |
| Typecheck, lint, workspace, production build | PASS |
| Unit/native | 289/289,21файл |
| Chromium | 123/123,0skipped/flaky/unexpected |
| WebKit | 123/123,0skipped/flaky/unexpected |
| Dev/start/stop, loopback cookies, actual access/business restart | PASS |
| Missing/corrupt database fail closed, main bytes/mtime lifecycle | PASS |
| Основная база после preview | Все35таблиц/metadata/ledger сохранены,integrityok/FK0 |
| Обычный hydrated login на main | Оба engine PASS,setupRequiredfalse,поляпусты,парольне вводился |

[Итоговый verification](BRAND_IDENTITY_VERIFICATION.json) сохраняет все14browser bundle results иSHA локального rawlog. [Source до](BRAND_IDENTITY_GATE_SOURCE_02.json) и[после](BRAND_IDENTITY_GATE_SOURCE_AFTER_02.json):196файлов,SHA`ec1e185404b5473c601ee974e54cf951b9925262721989c771bc5c9798f8df5d`,полное совпадение. Код после gate не менялся. Source не включает генерируемый Next next-env.d.ts и.DS_Store; зависимости/замороженные миграции неизменны.

[Манифест31PNG](BRAND_IDENTITY_SCREENSHOTS.json):8before+20final branding/integration+2actualmainlogin+1diagnostic. Все20финальных branding/integration PNG независимо визуально просмотрены; оба normal main-login PNG также просмотрены. Обрезки/наложения в проверенном scope не обнаружены, пропорции оригинального RS сохранены. Визуальная приемка владельцем остается отдельной. Ранние screenshots/logs остаются ignored и не перезаписываются.

Один production preview [127.0.0.1:4317/login](http://127.0.0.1:4317/login), wrapper75734/Next75735,execsession5980; слушает только127.0.0.1. Test ports4318–4320 освобождены. [Процесс](BRAND_IDENTITY_PREVIEW.json), [проверка входа](BRAND_IDENTITY_PREVIEW_LOGIN.json). Данные доступа прежние; bootstrap и ввод пароля владельца не выполнялись. Фиксация ограничена локальным Git, безpush/публикации.

После закрытия правки следующий этап остается отдельной задачей. Производственная обработка/QC/ReadyForPickup, выдача, счета, файлы, SSD и .app этим изменением не реализуются. Перед commit SQLite/backups/secrets/profiles/storageState/logs исключаются из Git. Публикации/push нет.
