-- Shifokor bir nechta bo'limda (2026-12-18, egasining ro'yxati 7-band:
-- «bitta vrach faqat bitta bo'limda emas, boshqa bo'limlarga ham ishlashi
-- mumkin, masalan stomatolog rentgen diagnostika ham qiladi»).
--
-- Doctor.departmentId — ASOSIY bo'lim bo'lib qoladi (hisobotdagi yorliq,
-- onlayn yozilish, ulushning oxirgi zaxira bo'limi). Bu jadval — QO'SHIMCHA
-- bo'limlar: shifokor shu bo'limlarning qabulida ham tanlanadi va shu
-- bo'limlarning xizmatlarini ko'radi. Ulush qabul bo'limi bo'yicha
-- hisoblanadi (DoctorServiceRate allaqachon bo'lim bo'yicha foizni biladi).
CREATE TABLE "DoctorDepartment" (
    "id"           TEXT PRIMARY KEY,
    "clinicId"     TEXT NOT NULL,
    "doctorId"     TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    CONSTRAINT "DoctorDepartment_clinic_fk" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id"),
    CONSTRAINT "DoctorDepartment_doctor_fk" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE CASCADE,
    CONSTRAINT "DoctorDepartment_department_fk" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "DoctorDepartment_unique"
    ON "DoctorDepartment"("doctorId", "departmentId");
CREATE INDEX "DoctorDepartment_department_idx"
    ON "DoctorDepartment"("departmentId");
