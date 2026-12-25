-- Onlayn yozilish sozlamalari (2026-12-25, klinika so'rovi — Maruf):
--   1. Botda (va saytda) faqat tanlangan shifokorlar ko'rinsin — «stomatologlar
--      qolsin, qolganlarini olib tashlang». Belgi shifokorda: 1 — yashirin.
--      Dastlab 0, ya'ni hamma avvalgidek ko'rinadi.
--   2. Yozilish vaqti qadami — «10:30, 12:30 emas, butun soat: 10, 11, 12, 1».
--      Daqiqada (15 / 20 / 30 / 60); NULL — avvalgidek 30. Bot yoki saytdan
--      yozilgan qabul shu uzunlikda bo'ladi.
-- Ikkalasini klinika egasi Sozlamalar → Integratsiyalar → «Onlayn yozilish»
-- kartasida o'zi o'zgartiradi.
ALTER TABLE "Doctor" ADD COLUMN "bookingHidden" BOOLEAN NOT NULL DEFAULT 0;
ALTER TABLE "Clinic" ADD COLUMN "bookingSlotMinutes" INTEGER;
