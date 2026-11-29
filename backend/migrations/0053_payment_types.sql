-- To'lov turlari (2026-11-28, DentaCRM'dagi «To'lov turlari» ro'yxati kabi).
--
-- Clinic.paymentMethods — klinika belgilagan to'lov turlari (JSON):
--   {"on": ["cash","card","humo",...], "custom": [{"id":"c1","label":"Kaspi","base":"Card"}]}
-- Bo'sh (NULL) — standart ro'yxat: Naqd, Karta, Click / Payme, O'tkazma, Sug'urta
-- (ya'ni hozirgi holat o'zgarmaydi).
--
-- Transaction.methodLabel — kassir tanlagan aniq nom («Humo terminal», «Payme»).
-- Hisob-kitob avvalgidek 5 ta asosiy toifa bo'yicha (Transaction.type):
-- kassa, terminal va Click solishtiruvi, hisobotlar o'zgarmaydi.
ALTER TABLE "Clinic" ADD COLUMN "paymentMethods" TEXT;
ALTER TABLE "Transaction" ADD COLUMN "methodLabel" TEXT;
