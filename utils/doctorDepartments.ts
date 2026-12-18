/* SHIFOKORNING BO'LIMLARI (2026-12-18, egasining ro'yxati 7-band:
   «bitta vrach faqat bitta bo'limda emas — stomatolog rentgen diagnostika
   ham qiladi»).

   Asosiy bo'lim — `departmentId`, qo'shimchalari — `extraDepartmentIds`
   (server: DoctorDepartment jadvali, migratsiya 0055). Ro'yxatlar
   shifokorni ikkala yo'l bilan ham topishi shu yerda, bitta joyda. */
import type { Doctor } from '../types';

type DoctorDeps = Pick<Doctor, 'departmentId' | 'extraDepartmentIds'>;

/** Shifokor shu bo'limda ishlaydimi: asosiy yoki qo'shimcha bo'limi. */
export function worksInDepartment(d: DoctorDeps, departmentId: string): boolean {
    return d.departmentId === departmentId || !!d.extraDepartmentIds?.includes(departmentId);
}

/** Shifokorning hamma bo'limlari: avval asosiysi, keyin qo'shimchalari. */
export function doctorDepartmentIds(d: DoctorDeps): string[] {
    const extras = (d.extraDepartmentIds || []).filter(x => x && x !== d.departmentId);
    return [...(d.departmentId ? [d.departmentId] : []), ...new Set(extras)];
}

/** Ro'yxatga tushadigan shifokorlar: faqat faollar (tanlangan bo'lsa —
    u ham); bo'limsiz shifokor har bo'limda qoladi. */
export function pickableDoctors<T extends DoctorDeps & Pick<Doctor, 'id' | 'status'>>(
    doctors: T[], departmentId?: string | null, currentId?: string,
): T[] {
    return doctors.filter(d => {
        if (currentId && d.id === currentId) return true;
        if (d.status !== 'Active') return false;
        return !departmentId || !d.departmentId || worksInDepartment(d, departmentId);
    });
}
