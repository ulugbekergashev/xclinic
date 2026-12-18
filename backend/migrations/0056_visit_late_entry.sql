-- Qabulni o'tgan sanaga ochish (2026-12-18, egasining ro'yxati 9-band:
-- «pasientlarni avvalgi datalarga yozish funksiyasi»).
--
-- Visit.date — qabul KUNI (o'tgan sana), lateEnteredAt — dasturga HAQIQATAN
-- kiritilgan vaqt. NULL — odatdagi qabul. Shu ustun bo'yicha kartada
-- «kech kiritilgan» belgisi chiqadi va o'sha kuni olingan to'lov qabul
-- kuniga yoziladi (`backend/lateEntry.ts`).
ALTER TABLE "Visit" ADD COLUMN "lateEnteredAt" DATETIME;
