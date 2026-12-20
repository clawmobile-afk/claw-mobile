# Claw Mobile — серверная основа

Этот каталог содержит серверную основу для аккаунтов, синхронизации и Claw Premium. Она рассчитана на **Yandex Cloud Functions (Node.js 22) + YDB Serverless + Yandex Cloud Postbox**. Секреты не хранятся в GitHub и не попадают в браузер.

## Что уже реализовано в API

- Вход без пароля по одноразовому коду на email (код живёт 10 минут, максимум 5 попыток, повторная отправка не чаще раза в минуту).
- Сессии с непрозрачным случайным токеном; в YDB хранится только SHA-256-хеш токена.
- Удаление аккаунта удаляет облачный снимок, активную подписку, email-привязку и сессии. Платёжные документы/заказы могут сохраняться отдельно, если этого требуют правила учёта.
- Личный снимок данных для каждого аккаунта.
- Синхронизация с контролем версии: устаревшее устройство получает 409 вместо незаметной перезаписи новой облачной копии.
- Создание платёжной ссылки Robokassa и активация Premium только после серверного ResultURL с корректной подписью и сверенной суммой.
- Продление срока Premium на месяц или год после подтверждённого платежа.

**Пока не включено:** автоматическое списание по рекуррентной подписке, облачное хранение фотоистории, автоматический деплой в облако. Фотоистория остаётся в локальной базе браузера и в ручном JSON-бэкапе. Текущие платёжные цены в приложении — 399 ₽/месяц и 3 350 ₽/год; они задаются серверными переменными, а не принимаются от браузера.

## Почему Yandex Cloud

Для российского рынка это более подходящая отправная точка, чем размещение пользовательских данных в зарубежном SaaS. У YDB Serverless есть ежемесячный бесплатный объём в 1 млн операций, у Cloud Functions — 1 млн вызовов, у API Gateway — 100 тыс. запросов. Это квоты, а не обещание полностью бесплатного продакшена: сверх них и за дополнительные ресурсы может начисляться плата. См. официальные условия: https://yandex.cloud/ru/docs/billing/concepts/serverless-free-tier и https://yandex.cloud/ru/services/api-gateway.

## 1. Создать базу YDB

1. Создай облако и каталог в Yandex Cloud, подключи платёжный аккаунт и проверь условия free tier.
2. Создай **YDB Serverless** в регионе `ru-central1`.
3. Создай сервисный аккаунт для Cloud Function и выдай ему доступ к этой базе (роль YDB Editor на нужную базу).
4. Выполни SQL из `backend/schema.sql` в редакторе запросов YDB.
5. Скопируй строку подключения вида `grpcs://ydb.serverless.yandexcloud.net:2135/ru-central1/<cloud-id>/<database-id>`.

## 2. Настроить отправку кодов по email

1. В Yandex Cloud Postbox создай адрес отправителя и подтверди домен отправителя.
2. Назначь сервисному аккаунту отправки роль `postbox.sender`.
3. Создай статический ключ доступа для Postbox. Секретную часть сохрани только в защищённых переменных Cloud Function.
4. Подробная инструкция: https://yandex.cloud/ru/docs/postbox/operations/send-email.

## 3. Создать Cloud Function

1. Создай функцию с runtime **Node.js 22**.
2. Загрузи содержимое каталога `backend` вместе с установленными зависимостями (после `npm install`).
3. Укажи точку входа: `index.handler`.
4. Привяжи сервисный аккаунт с доступом к YDB.
5. Добавь переменные окружения:

| Переменная | Значение |
|---|---|
| `YDB_CONNECTION_STRING` | Строка подключения к YDB |
| `OTP_PEPPER` | Случайная строка не короче 32 символов |
| `APP_ORIGIN` | `https://clawmobile-afk.github.io` |
| `POSTBOX_ACCESS_KEY_ID` | ID ключа Postbox |
| `POSTBOX_SECRET_ACCESS_KEY` | Секретный ключ Postbox |
| `POSTBOX_FROM_EMAIL` | Подтверждённый адрес отправителя |
| `ROBOKASSA_LOGIN` | Логин магазина, только после регистрации |
| `ROBOKASSA_PASSWORD1` | Пароль №1 Robokassa |
| `ROBOKASSA_PASSWORD2` | Пароль №2 Robokassa |
| `ROBOKASSA_TEST_PASSWORD1` | Тестовый пароль №1, если отличается |
| `ROBOKASSA_TEST_PASSWORD2` | Тестовый пароль №2, если отличается |
| `ROBOKASSA_TEST_MODE` | `true` до завершения тестов |
| `ROBOKASSA_HASH_ALGORITHM` | Обычно `md5`, как настроено в кабинете |
| `PREMIUM_MONTHLY_PRICE` | `399` |
| `PREMIUM_YEARLY_PRICE` | `3350` |

Не вставляй ключи и пароли в `index.html`, `config.js`, GitHub Issues или переписку.

## 4. Создать API Gateway

1. Создай API Gateway и импортируй `backend/api-gateway.yaml`.
2. Замени все значения `REPLACE_WITH_FUNCTION_ID` на ID созданной функции.
3. Замени `REPLACE_WITH_INVOKER_SERVICE_ACCOUNT_ID` на сервисный аккаунт, которому разрешён вызов функции.
4. Укажи домен API Gateway в поле `servers` спецификации.
5. После публикации проверь `GET /health`: ответ должен быть `{"ok":true,"service":"claw-mobile-api"}`.

## 5. Подключить Robokassa

Robokassa требует аккаунт магазина, MerchantLogin и пароли №1/№2; ResultURL должен указывать на `https://<API-GATEWAY-DOMAIN>/billing/result`. В кабинете нужно выбрать тот же алгоритм подписи, что задан в `ROBOKASSA_HASH_ALGORITHM`.

Для цифровых сервисов рекуррентные платежи доступны по предварительному согласованию. Поэтому первая версия сервера продлевает Premium на оплаченный срок, но не делает автоматические списания. Сначала пройди проверку магазина и тестовый платёж. Официальные инструкции:
- https://docs.robokassa.ru/ru/quick-start.html
- https://docs.robokassa.ru/ru/notifications-and-redirects.html
- https://docs.robokassa.ru/ru/recurring-payments

Перед реальным приёмом денег проверь требования к статусу продавца, оферте, возвратам и чекам для выбранного налогового режима.

## API маршруты

- `POST /auth/request-code` — отправить код.
- `POST /auth/verify` — подтвердить код и получить сессию.
- `GET /auth/me` — аккаунт и статус Premium.
- `POST /auth/logout` — завершить сессию.
- `POST /auth/delete-account` — удалить аккаунт и облачные данные.
- `GET /sync/pull` — получить облачный снимок.
- `PUT /sync/push` — сохранить снимок с `expectedRevision`.
- `POST /billing/create` — создать платёжную ссылку (`plan: monthly|yearly`).
- `POST /billing/result` — серверное уведомление Robokassa.

Все маршруты, кроме `/health`, `/auth/request-code`, `/auth/verify` и webhook, требуют `Authorization: Bearer <session-token>`.
