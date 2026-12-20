-- Claw Mobile account, cloud sync and Premium schema for Yandex Managed Service for YDB.
-- Create these tables in the YDB database before deploying backend/index.mjs.

CREATE TABLE Users (
  user_id Utf8 NOT NULL,
  email Utf8 NOT NULL,
  created_at Utf8 NOT NULL,
  PRIMARY KEY (user_id)
);

CREATE TABLE UserEmails (
  email Utf8 NOT NULL,
  user_id Utf8 NOT NULL,
  PRIMARY KEY (email)
);

CREATE TABLE LoginCodes (
  email Utf8 NOT NULL,
  code_hash Utf8 NOT NULL,
  expires_at Utf8 NOT NULL,
  attempts Uint64 NOT NULL,
  sent_at Utf8 NOT NULL,
  PRIMARY KEY (email)
);

CREATE TABLE Sessions (
  token_hash Utf8 NOT NULL,
  user_id Utf8 NOT NULL,
  expires_at Utf8 NOT NULL,
  created_at Utf8 NOT NULL,
  PRIMARY KEY (token_hash)
);

CREATE TABLE UserData (
  user_id Utf8 NOT NULL,
  revision Uint64 NOT NULL,
  payload Utf8 NOT NULL,
  updated_at Utf8 NOT NULL,
  PRIMARY KEY (user_id)
);

CREATE TABLE PaymentOrders (
  invoice_id Utf8 NOT NULL,
  user_id Utf8 NOT NULL,
  plan Utf8 NOT NULL,
  amount Utf8 NOT NULL,
  status Utf8 NOT NULL,
  created_at Utf8 NOT NULL,
  paid_at Utf8,
  PRIMARY KEY (invoice_id)
);

CREATE TABLE Subscriptions (
  user_id Utf8 NOT NULL,
  plan Utf8 NOT NULL,
  status Utf8 NOT NULL,
  expires_at Utf8 NOT NULL,
  provider Utf8 NOT NULL,
  updated_at Utf8 NOT NULL,
  PRIMARY KEY (user_id)
);
