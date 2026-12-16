-- Shifokor ulushini HAR KUNI berish (2026-12-16, klinika so'rovi:
-- «shifokor ulushini faqat oy oxiridamas, har kuni berish mumkin bo'lsin,
-- xarajatlarga qo'shib qo'y»).
--
-- Ilgari ulush oyiga BIR MARTA, oy yopilgach to'lanardi (StaffSalaryPayment,
-- oyiga bitta qator — unikal indeks). Endi oy ichida istalgan kuni «Berish»:
-- shu paytgacha ishlab topilgan va hali berilmagan foiz ulushi beriladi,
-- kassada `DoctorShare` xarajati bo'lib chiqadi. Oy yopilganda
-- StaffSalaryPayment faqat QOLGANINI (va fix maosh, bonus, jarimani) to'laydi.
--
-- seq — shu shifokorning shu oydagi nechanchi berishi. (doctorId, period, seq)
-- unikal: ikki kompyuterdan bir vaqtda bosilsa ikkinchisi shu indeksga
-- uriladi va pul ikki marta chiqmaydi.
CREATE TABLE "DoctorSharePayout" (
    "id"         TEXT PRIMARY KEY,
    "clinicId"   TEXT NOT NULL,
    "doctorId"   TEXT NOT NULL,
    "period"     TEXT NOT NULL,
    "seq"        INTEGER NOT NULL,
    "amount"     REAL NOT NULL,
    "method"     TEXT,
    "expenseId"  TEXT,
    "paidAt"     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidByName" TEXT,
    CONSTRAINT "DoctorSharePayout_clinic_fk" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id"),
    CONSTRAINT "DoctorSharePayout_doctor_fk" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id"),
    CONSTRAINT "DoctorSharePayout_expense_fk" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id")
);
CREATE UNIQUE INDEX "DoctorSharePayout_seq_unique"
    ON "DoctorSharePayout"("doctorId", "period", "seq");
CREATE INDEX "DoctorSharePayout_clinic_idx"
    ON "DoctorSharePayout"("clinicId", "period");
