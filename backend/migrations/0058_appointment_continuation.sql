-- «Davomi» (2026-12-22, klinika so'rovi): kalendarga yozilgan bemor oldin
-- puli olingan ishning keyingi bosqichiga keladi (koronka: o'lcham olish →
-- sementlash). Bemor kelganda xizmat kassaga QAYTA yozilmasligi uchun yozuv
-- qaysi oldingi ishning davomi ekanini eslab qoladi — TreatmentProcedure.id.
--
-- Tashqi kalit yo'q: oldingi ish o'chirilsa belgi shunchaki eskiradi, server
-- uni bemor kelganda qayta tekshiradi (backend/continuation.ts) va pulsiz
-- qayd qilmaydi.
ALTER TABLE "Appointment" ADD COLUMN "continuationOf" TEXT;
